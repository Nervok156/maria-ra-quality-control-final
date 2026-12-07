import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { fetchNotifications, markAsRead, markAllAsRead, AppNotification } from '../api/notificationsAPI';
import { Employee } from '../types';

export default function NotificationBell({ currentUser }: { currentUser: Employee }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [open, setOpen] = useState(false);

  const unreadCount = items.filter(i => i.status !== 'read').length;

  useEffect(() => {
    // Функция загрузки уведомлений
    const loadNotifs = () => {
      fetchNotifications(currentUser.id).then(setItems).catch(console.error);
    };

    // Загружаем сразу при входе
    loadNotifs();

    // ⏱️ АВТООБНОВЛЕНИЕ: каждые 5 секунд проверяем, не изменились ли уведомления в базе
    const interval = setInterval(loadNotifs, 5000);

    const uniqueChannelId = `notif:${currentUser.id}:${Math.random().toString(36).substring(2, 9)}`;

    // Слушаем Realtime (для мгновенного появления новых)
    const channel = supabase
      .channel(uniqueChannelId)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `employee_id=eq.${currentUser.id}` },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            const newNotif = payload.new as AppNotification;
            if (newNotif.channel === 'in_app') setItems(prev => [newNotif, ...prev]);
          } else if (payload.eventType === 'UPDATE') {
            const updatedNotif = payload.new as AppNotification;
            setItems(prev => prev.map(i => i.id === updatedNotif.id ? { ...i, status: updatedNotif.status } : i));
          }
        }
      )
      .subscribe();

    return () => { 
      clearInterval(interval); // Очищаем таймер при выходе
      supabase.removeChannel(channel); 
    };
  }, [currentUser.id]);

  const handleMarkAllRead = async () => {
    // Мгновенно убираем красный бейджик в интерфейсе
    setItems(prev => prev.map(i => ({ ...i, status: 'read' })));
    // Отправляем запрос в базу
    await markAllAsRead(currentUser.id);
  };

  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="relative p-2 rounded-full hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer">
        <Bell className="w-5 h-5 text-gray-600 dark:text-slate-300" />
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 max-h-96 overflow-y-auto bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl shadow-lg z-50">
          <div className="flex justify-between items-center p-3 border-b border-gray-100 dark:border-slate-800 bg-gray-50 dark:bg-slate-800/50 rounded-t-xl">
            <span className="text-xs font-black uppercase text-gray-700 dark:text-slate-200">Уведомления</span>
            <button onClick={handleMarkAllRead} className="text-[10px] text-green-600 font-bold hover:underline cursor-pointer">
              Прочитать все
            </button>
          </div>

          {items.length === 0 ? (
            <div className="p-6 text-center text-xs text-gray-400">Пока нет уведомлений</div>
          ) : (
            items.map(n => (
              <div key={n.id} onClick={() => n.status !== 'read' && markAsRead(n.id).then(() => setItems(prev => prev.map(i => i.id === n.id ? { ...i, status: 'read' } : i)))} className={`p-3 border-b border-gray-50 dark:border-slate-800 cursor-pointer hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors ${n.status !== 'read' ? 'bg-green-50/50 dark:bg-green-950/20' : ''}`}>
                <div className="text-xs font-bold text-gray-800 dark:text-slate-200">{n.title}</div>
                <div className="text-[11px] text-gray-500 mt-0.5">{n.body}</div>
                <div className="text-[9px] text-gray-400 mt-1">{new Date(n.created_at).toLocaleString('ru-RU')}</div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}