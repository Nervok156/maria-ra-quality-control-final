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

// АВТОМАТИЧЕСКАЯ ПРОВЕРКА СРОКОВ (та самая функция)
export async function checkExpiringProducts(currentUserId: string) {
  try {
    console.log("🔍 Начинаем проверку сроков годности...");
    
    const today = new Date();
    const twoDaysLater = new Date();
    twoDaysLater.setDate(today.getDate() + 2);
    
    const todayStr = today.toISOString().split('T')[0];
    const laterStr = twoDaysLater.toISOString().split('T')[0];

    // 1. Ищем партии с истекающим сроком
    const { data: batches, error } = await supabase
      .from('batches')
      .select('*, products(name)')
      .gt('quantity', 0)
      .eq('is_written_off', false)
      .lte('expiration_date', laterStr); 

    if (error) throw error;
    
    if (!batches || batches.length === 0) {
      console.log("✅ Проблемных партий не найдено.");
      return;
    }

    console.log(`⚠️ Найдено ${batches.length} проблемных партий.`);

    // 2. Получаем email текущего пользователя
    const { data: employee } = await supabase
      .from('employees')
      .select('id, email')
      .eq('id', currentUserId)
      .single();

    if (!employee) return;

    // 3. Для каждой партии создаем уведомления
    for (const batch of batches) {
      const productName = batch.products?.name || 'Неизвестный товар';
      const isExpired = batch.expiration_date < todayStr;
      const title = isExpired ? `❌ ПРОСРОЧЕНО: ${productName}` : `⏰ Истекает срок: ${productName}`;
      const body = isExpired 
        ? `Партия ${batch.id.slice(-4)} просрочена ${batch.expiration_date}. Требуется списание.`
        : `Партия ${batch.id.slice(-4)} истекает ${batch.expiration_date}. Остаток: ${batch.quantity} шт.`;

      // Проверяем, не создавали ли мы уже уведомление по этой партии сегодня
      const { data: existing } = await supabase
        .from('notifications')
        .select('id')
        .eq('employee_id', employee.id)
        .eq('event_type', isExpired ? 'expired' : 'expiring_soon')
        .like('body', `%${batch.id.slice(-4)}%`)
        .gte('created_at', todayStr);

      if (existing && existing.length > 0) continue; // Уже есть, пропускаем

      // 4. Создаем запись в базе (колокольчик)
      await createNotification({
        employee_id: employee.id,
        event_type: isExpired ? 'expired' : 'expiring_soon',
        channel: 'in_app',
        title: title,
        body: body,
      });
      console.log(`🔔 Создано уведомление: ${title}`);

      // 5. Пытаемся отправить письмо (в отдельном try-catch)
      if (employee.email) {
        try {
          await supabase.functions.invoke('send-email', {
            body: {
              to: employee.email,
              subject: title,
              html: `<h2>${title}</h2><p>${body}</p><p>Пожалуйста, примите меры.</p>`
            }
          });
          console.log(`📧 Письмо отправлено на ${employee.email}`);
        } catch (emailErr) {
          console.error("❌ Не удалось отправить письмо:", emailErr);
        }
      }
    }
    console.log("✅ Проверка сроков завершена.");
  } catch (err) {
    console.error('Критическая ошибка при проверке сроков:', err);
  }
}