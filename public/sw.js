// public/sw.js
self.addEventListener('push', function(event) {
  // Если пришел пуш, парсим данные
  const data = event.data ? event.data.json() : {};
  
  const title = data.title || 'Мария-Ра';
  const options = {
    body: data.body || 'Новое уведомление в системе',
    // Здесь можно указать путь к иконке (например, логотипу твоего сайта)
    icon: '/vite.svg', 
    badge: '/vite.svg'
  };

  // Показываем системное окно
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