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
    .neq('status', 'read'); // <--- ИЗМЕНЕНО ЗДЕСЬ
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
    .insert([{ ...input, status: 'sent' }]) // <--- ИЗМЕНЕНО ЗДЕСЬ
    .select()
    .single();
  if (error) throw error;
  return data;
}

// АВТОМАТИЧЕСКАЯ ПРОВЕРКА СРОКОВ (стабильная версия с автоочисткой)
export async function checkExpiringProducts(currentUserId: string) {
  try {
    const today = new Date();
    const twoDaysLater = new Date();
    twoDaysLater.setDate(today.getDate() + 2);
    const todayStr = today.toISOString().split('T')[0];
    const laterStr = twoDaysLater.toISOString().split('T')[0];

    // 1. Ищем актуальные проблемные партии
    const { data: batches } = await supabase
      .from('batches')
      .select('*, products(name)')
      .gt('quantity', 0)
      .eq('is_written_off', false)
      .lte('expiration_date', laterStr); 

    const activeBatchSuffixes = new Set((batches || []).map(b => b.id.slice(-4)));
    
    // 2. Ищем висящие непрочитанные уведомления
    const { data: unreadNotifs } = await supabase
      .from('notifications')
      .select('*')
      .eq('employee_id', currentUserId)
      .in('status', ['pending', 'sent']) // <--- ИЗМЕНЕНО ЗДЕСЬ
      .in('event_type', ['expired', 'expiring_soon']);

    // 3. АВТООЧИСТКА (убираем бейджики для списанных товаров)
    if (unreadNotifs && unreadNotifs.length > 0) {
      for (const notif of unreadNotifs) {
        // Ищем 4 цифры партии в тексте уведомления
        const match = notif.body.match(/Партия (\w+)/);
        const batchSuffix = match ? match[1] : null;
        
        // Если партии больше нет на полке — помечаем уведомление как прочитанное
        if (batchSuffix && !activeBatchSuffixes.has(batchSuffix)) {
          await supabase
            .from('notifications')
            .update({ status: 'read', read_at: new Date().toISOString() })
            .eq('id', notif.id);
        }
      }
    }

    if (!batches || batches.length === 0) return;

    const { data: employee } = await supabase.from('employees').select('id, email').eq('id', currentUserId).single();
    if (!employee) return;

    // 4. Создание новых уведомлений (только если их еще нет)
    for (const batch of batches) {
      const isExpired = batch.expiration_date < todayStr;
      const title = isExpired ? `❌ ПРОСРОЧЕНО: ${batch.products?.name}` : `⏰ Истекает срок: ${batch.products?.name}`;
      const body = isExpired 
        ? `Партия ${batch.id.slice(-4)} просрочена ${batch.expiration_date}. Требуется списание.`
        : `Партия ${batch.id.slice(-4)} истекает ${batch.expiration_date}. Остаток: ${batch.quantity} шт.`;

      // Ищем, есть ли уже уведомление по этой партии, созданное сегодня
      const { data: existing } = await supabase
        .from('notifications')
        .select('id')
        .eq('employee_id', employee.id)
        .like('body', `%${batch.id.slice(-4)}%`) // Надежный поиск по тексту
        .gte('created_at', todayStr);

      if (existing && existing.length > 0) continue; // Уже есть, не дублируем!

      await createNotification({
        employee_id: employee.id,
        event_type: isExpired ? 'expired' : 'expiring_soon',
        channel: 'in_app',
        title: title,
        body: body,
      });
    }
  } catch (err) {
    console.error(err);
  }
}