import { supabase } from './supabaseClient';

// Вспомогательная функция для конвертации ключа
function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Главная функция подписки
export async function subscribeToPush(employeeId: string) {
  try {
    // 1. Проверяем поддержку браузером
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      throw new Error('Ваш браузер не поддерживает Push-уведомления');
    }

    // 2. Запрашиваем разрешение у пользователя
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('Вы отклонили запрос на уведомления');
    }

    // 3. Регистрируем Service Worker (тот файл, что мы создали в public)
    const registration = await navigator.serviceWorker.register('/sw.js');
    
    // 4. Подписываемся на пуши с помощью публичного ключа
    const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
    if (!vapidPublicKey) throw new Error('Не найден VAPID ключ');

    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
    });

    // 5. Сохраняем подписку в базу Supabase
    const subJson = subscription.toJSON();
    await supabase.from('push_subscriptions').upsert({
      employee_id: employeeId,
      endpoint: subJson.endpoint!,
      p256dh: subJson.keys!.p256dh,
      auth: subJson.keys!.auth,
      user_agent: navigator.userAgent,
    }, { onConflict: 'endpoint' });

    return true;
  } catch (error) {
    console.error('Ошибка подписки на пуши:', error);
    throw error;
  }
}