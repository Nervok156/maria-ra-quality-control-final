import { supabase } from '../lib/supabaseClient';

export interface AppNotification {
  id: string;
  employee_id: string;
  event_type: string;
  channel: string;
  title: string;
  body: string;
  status: 'pending' | 'sent' | 'failed' | 'read';
  created_at: string;
}

export async function fetchNotifications(employeeId: string) {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('employee_id', employeeId)
    .eq('channel', 'in_app')
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) throw error;
  return data as AppNotification[];
}

export async function markAsRead(id: string) {
  const { error } = await supabase
    .from('notifications')
    .update({ status: 'read', read_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

export async function markAllAsRead(employeeId: string) {
  const { error } = await supabase
    .from('notifications')
    .update({ status: 'read', read_at: new Date().toISOString() })
    .eq('employee_id', employeeId)
    .eq('status', 'sent');
  if (error) throw error;
}

// Функция для создания уведомления
export async function createNotification(input: {
  employee_id: string;
  event_type: string;
  channel: 'in_app' | 'email' | 'push';
  title: string;
  body: string;
  payload?: Record<string, unknown>;
}) {
  const { data, error } = await supabase
    .from('notifications')
    .insert([{ ...input, status: 'pending' }])
    .select()
    .single();
  if (error) throw error;
  return data;
}

// АВТОМАТИЧЕСКАЯ ПРОВЕРКА СРОКОВ (с автоочисткой решенных проблем)
// АВТОМАТИЧЕСКАЯ ПРОВЕРКА СРОКОВ (пуленепробиваемая автоочистка)
export async function checkExpiringProducts(currentUserId: string) {
  try {
    console.log("🔍 Начинаем проверку сроков годности...");
    
    const today = new Date();
    const twoDaysLater = new Date();
    twoDaysLater.setDate(today.getDate() + 2);
    
    const todayStr = today.toISOString().split('T')[0];
    const laterStr = twoDaysLater.toISOString().split('T')[0];

    // 1. Ищем партии с истекающим сроком (только те, что еще лежат на полках)
    const { data: batches, error } = await supabase
      .from('batches')
      .select('*, products(name)')
      .gt('quantity', 0)
      .eq('is_written_off', false)
      .lte('expiration_date', laterStr); 

    if (error) throw error;
    
    // Создаем список "хвостов" ID партий, которые сейчас проблемные (например, '5757')
    const activeBatchSuffixes = new Set((batches || []).map(b => b.id.slice(-4)));

    // 2. Получаем текущие непрочитанные уведомления
    const { data: unreadNotifs } = await supabase
      .from('notifications')
      .select('*')
      .eq('employee_id', currentUserId)
      .eq('status', 'sent')
      .in('event_type', ['expired', 'expiring_soon']);

    // 3. АВТООЧИСТКА
    if (unreadNotifs && unreadNotifs.length > 0) {
      for (const notif of unreadNotifs) {
        // Ищем в тексте уведомления 4 цифры партии (например, "Партия 5757 просрочена...")
        const match = notif.body.match(/Партия (\w+)/);
        const batchSuffix = match ? match[1] : null;
        
        // Если партии из уведомления больше нет в списке активных — значит, её списали
        if (batchSuffix && !activeBatchSuffixes.has(batchSuffix)) {
          console.log(`✅ Товар списан. Убираем уведомление для партии ${batchSuffix}`);
          await supabase
            .from('notifications')
            .update({ status: 'read', read_at: new Date().toISOString() })
            .eq('id', notif.id);
        }
      }
    }

    if (!batches || batches.length === 0) {
      console.log("✅ Проблемных партий не найдено.");
      return;
    }

    // 4. Получаем email текущего пользователя
    const { data: employee } = await supabase
      .from('employees')
      .select('id, email')
      .eq('id', currentUserId)
      .single();

    if (!employee) return;

    // 5. Создаем уведомления только для реально существующих проблем
    for (const batch of batches) {
      const productName = batch.products?.name || 'Неизвестный товар';
      const isExpired = batch.expiration_date < todayStr;
      const title = isExpired ? `❌ ПРОСРОЧЕНО: ${productName}` : `⏰ Истекает срок: ${productName}`;
      const body = isExpired 
        ? `Партия ${batch.id.slice(-4)} просрочена ${batch.expiration_date}. Требуется списание.`
        : `Партия ${batch.id.slice(-4)} истекает ${batch.expiration_date}. Остаток: ${batch.quantity} шт.`;

      // Проверяем, не создавали ли мы уже уведомление по этой партии
      const { data: existing } = await supabase
        .from('notifications')
        .select('id')
        .eq('employee_id', employee.id)
        .like('body', `%${batch.id.slice(-4)}%`)
        .gte('created_at', todayStr); // Ищем созданные сегодня

      if (existing && existing.length > 0) continue; // Уже есть, пропускаем

      await createNotification({
        employee_id: employee.id,
        event_type: isExpired ? 'expired' : 'expiring_soon',
        channel: 'in_app',
        title: title,
        body: body,
      });
      console.log(`🔔 Создано уведомление: ${title}`);
    }
  } catch (err) {
    console.error('Ошибка при проверке сроков:', err);
  }
}