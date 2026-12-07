import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import webpush from 'https://esm.sh/web-push@3.6.7'

// Подключаемся к базе (используем сервисный ключ, чтобы читать подписки всех юзеров)
const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
)

// Настраиваем Web Push
webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT')!,
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!
)

serve(async (req) => {
  try {
    const { employee_id, title, body } = await req.json()

    // 1. Ищем все подписки этого пользователя
    const { data: subscriptions } = await supabase
      .from('push_subscriptions')
      .select('*')
      .eq('employee_id', employee_id)

    if (!subscriptions || subscriptions.length === 0) {
      return new Response("Нет подписок", { status: 200 })
    }

    // 2. Отправляем пуш на каждое устройство
    const payload = JSON.stringify({ title, body })
    const promises = subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth }
          },
          payload
        )
      } catch (error: any) {
        // Если подписка устарела (410 Gone), удаляем её из базы
        if (error.statusCode === 410 || error.statusCode === 404) {
          await supabase.from('push_subscriptions').delete().eq('id', sub.id)
        }
      }
    })

    await Promise.all(promises)
    return new Response("Пуши отправлены", { status: 200 })

  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 })
  }
})