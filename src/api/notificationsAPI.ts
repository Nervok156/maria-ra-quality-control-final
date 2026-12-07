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
  payload?: any;
}

// Получить уведомления для пользователя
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

// Пометить одно как прочитанное
export async function markAsRead(id: string) {
  const { error } = await supabase
    .from('notifications')
    .update({ status: 'read', read_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw error;
}

// Пометить все как прочитанные
export async function markAllAsRead(employeeId: string) {
  const { error } = await supabase
    .from('notifications')
    .update({ status: 'read', read_at: new Date().toISOString() })
    .eq('employee_id', employeeId)
    .neq('status', 'read'); // Обновляем всё, что еще не прочитано
  if (error) throw error;
}

// Создание уведомления (сразу со статусом 'sent')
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
    .insert([{ ...input, status: 'sent' }]) // Статус sent, чтобы оно сразу появилось
    .select()
    .single();
  if (error) throw error;
  return data;
}

// АВТОМАТИЧЕСКАЯ ПРОВЕРКА СРОКОВ (с автоочисткой и отправкой Email/Push)
export async function checkExpiringProducts(currentUserId: string) {
  try {
    const today = new Date();
    const twoDaysLater = new Date();
    twoDaysLater.setDate(today.getDate() + 2);
    const todayStr = today.toISOString().split('T')[0];
    const laterStr = twoDaysLater.toISOString().split('T')[0];

    // 1. Ищем актуальные проблемные партии (просроченные или истекающие через 2 дня)
    const { data: batches, error } = await supabase
      .from('batches')
      .select('*, products(name)')
      .gt('quantity', 0)
      .eq('is_written_off', false)
      .lte('expiration_date', laterStr); 

    if (error) throw error;

    const activeBatchSuffixes = new Set((batches || []).map(b => b.id.slice(-4)));

    // 2. Ищем висящие непрочитанные уведомления (для автоочистки)
    const { data: unreadNotifs } = await supabase
      .from('notifications')
      .select('*')
      .eq('employee_id', currentUserId)
      .in('status', ['pending', 'sent'])
      .in('event_type', ['expired', 'expiring_soon']);

    // 3. АВТООЧИСТКА: Если товар списан, убираем его уведомление
    if (unreadNotifs && unreadNotifs.length > 0) {
      for (const notif of unreadNotifs) {
        const match = notif.body.match(/Партия (\w+)/);
        const batchSuffix = match ? match[1] : null;
        
        if (batchSuffix && !activeBatchSuffixes.has(batchSuffix)) {
          await supabase
            .from('notifications')
            .update({ status: 'read', read_at: new Date().toISOString() })
            .eq('id', notif.id);
        }
      }
    }

    if (!batches || batches.length === 0) return;

    // 4. Получаем данные пользователя (email)
    const { data: employee } = await supabase
      .from('employees')
      .select('id, email')
      .eq('id', currentUserId)
      .single();
    
    if (!employee) return;

    // 5. Создаем новые уведомления и отправляем их
    for (const batch of batches) {
      const isExpired = batch.expiration_date < todayStr;
      const title = isExpired ? `❌ ПРОСРОЧЕНО: ${batch.products?.name}` : `⏰ Истекает срок: ${batch.products?.name}`;
      const body = isExpired 
        ? `Партия ${batch.id.slice(-4)} просрочена ${batch.expiration_date}. Требуется списание.`
        : `Партия ${batch.id.slice(-4)} истекает ${batch.expiration_date}. Остаток: ${batch.quantity} шт.`;

      // Проверяем, не создавали ли мы уже уведомление по этой партии сегодня
      const { data: existing } = await supabase
        .from('notifications')
        .select('id')
        .eq('employee_id', employee.id)
        .like('body', `%${batch.id.slice(-4)}%`)
        .gte('created_at', todayStr);

      if (existing && existing.length > 0) continue; // Уже есть, пропускаем

      // Создаем запись (Колокольчик)
      await createNotification({
        employee_id: employee.id,
        event_type: isExpired ? 'expired' : 'expiring_soon',
        channel: 'in_app',
        title: title,
        body: body,
        payload: { batchId: batch.id }
      });

      // Отправляем EMAIL
      if (employee.email) {
        try {
          await supabase.functions.invoke('send-email', {
            body: {
              to: employee.email,
              subject: title,
              html: `<h2>${title}</h2><p>${body}</p><p>Пожалуйста, примите меры.</p>`
            }
          });
        } catch (emailErr) {
          console.error("❌ Ошибка отправки Email:", emailErr);
        }
      }

      // Отправляем PUSH
      try {
        await supabase.functions.invoke('send-push', {
          body: {
            employee_id: employee.id,
            title: title,
            body: body
          }
        });
        console.log("🔔 Пуш отправлен");
      } catch (pushErr) {
        console.error("❌ Ошибка отправки Пуша:", pushErr);
      }
    }
  } catch (err) {
    console.error('Критическая ошибка при проверке сроков:', err);
  }
}