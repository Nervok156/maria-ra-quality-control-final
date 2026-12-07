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

    const activeBatchIds = new Set((batches || []).map(b => b.id));

    // 2. Ищем висящие непрочитанные уведомления
    const { data: unreadNotifs } = await supabase
      .from('notifications')
      .select('*')
      .eq('employee_id', currentUserId)
      .eq('status', 'sent')
      .in('event_type', ['expired', 'expiring_soon']);

    // 3. Очистка
    if (unreadNotifs && unreadNotifs.length > 0) {
      for (const notif of unreadNotifs) {
        // Берем ID партии из payload (если есть), иначе вытаскиваем из текста
        const batchId = notif.payload?.batchId;
        
        if (batchId && !activeBatchIds.has(batchId)) {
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

    // 4. Создание новых
    for (const batch of batches) {
      const isExpired = batch.expiration_date < todayStr;
      const title = isExpired ? `❌ ПРОСРОЧЕНО: ${batch.products?.name}` : `⏰ Истекает срок: ${batch.products?.name}`;
      const body = `Партия ${batch.id.slice(-4)}...`; // (сокращенно)

      const { data: existing } = await supabase
        .from('notifications')
        .select('id')
        .eq('employee_id', employee.id)
        .eq('payload->>batchId', batch.id) // ТОЧНЫЙ ПОИСК ПО ID ПАРТИИ
        .gte('created_at', todayStr);

      if (existing && existing.length > 0) continue; 

      await createNotification({
        employee_id: employee.id,
        event_type: isExpired ? 'expired' : 'expiring_soon',
        channel: 'in_app',
        title: title,
        body: body,
        payload: { batchId: batch.id } // ОБЯЗАТЕЛЬНО СОХРАНЯЕМ ID
      });
    }
  } catch (err) {
    console.error(err);
  }
}