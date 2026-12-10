self.addEventListener('push', function(event) {
  let data = {};
  try {
    if (event.data) data = event.data.json();
  } catch (e) {
    console.error('Ошибка парсинга push:', e);
  }

  const title = data.title || 'Мария-Ра';
  const options = {
    body: data.body || 'Новое уведомление',
    icon: '/vite.svg',
    badge: '/vite.svg'
  };

  // ОБЯЗАТЕЛЬНО: ждем, пока уведомление покажется
  event.waitUntil(self.registration.showNotification(title, options));
});
// Обработка клика по уведомлению (чтобы открывался сайт)
self.addEventListener('notificationclick', function(event) {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window' }).then(windowClients => {
      // Если сайт уже открыт — фокусируемся на нем
      for (var i = 0; i < windowClients.length; i++) {
        var client = windowClients[i];
        if (client.url === '/' && 'focus' in client) {
          return client.focus();
        }
      }
      // Если нет — открываем новую вкладку
      if (clients.openWindow) {
        return clients.openWindow('/');
      }
    })
  );
});