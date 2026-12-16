# Ручная проверка на Windows (тестовый vault + тестовый Supabase)

Инструкция для приёмки PR #1 (Stage I, хаб 1.2.0). Всё делается в **отдельном** vault и в **отдельном бесплатном**
проекте Supabase. Рабочий vault и production-проект (`eravzmmusvdtsqsxplij`) не трогаются.

> Никогда не вставляйте в плагин или в чат `service_role` / `secret` ключ. Плагину нужен только publishable (anon) ключ.

## 0. Что понадобится

- Windows 10/11, Obsidian ≥ 1.8.7 (лучше проверить и на последней версии).
- Аккаунт на https://supabase.com (бесплатный план, лимит 2 активных проекта).
  Существующий production-проект (`eravzmmusvdtsqsxplij`) уже занимает одно место в этом лимите, поэтому свободным
  остаётся одно. Для основного ручного тестирования достаточно **одного** отдельного тестового проекта.
- Готовая сборка плагина из CI: ZIP с `main.js`, `manifest.json`, `styles.css` (как скачать — раздел 4). Локальная
  сборка не нужна; по желанию её можно сделать так: `git checkout stage-1-reliability-security`, `npm ci`, `npm run build`.
- Аккаунт GitHub: артефакты Actions можно скачать только после входа в GitHub.
- Два-три почтовых адреса для тестовых аккаунтов (A, B, и при желании C для проверки «друзей»).
  Подойдут адреса вида `you+a@gmail.com`, `you+b@gmail.com`.

## 1. Отдельный тестовый vault

1. Obsidian → «Open another vault» → «Create new vault», имя например `ObsiGama-TEST`, папка `C:\ObsiGama-TEST`.
2. Settings → Community plugins → «Turn on community plugins».
3. Не включайте Obsidian Sync для этого vault.

## 2. Тестовый проект Supabase (изолированная база)

1. https://supabase.com/dashboard → New project. Имя `obsigama-test`, свой пароль БД, ближайший регион, Free.
2. Дождитесь статуса «Healthy».
3. Authentication → Sign In / Providers → Email: включён. Для удобства тестов можно выключить «Confirm email»
   (только в тестовом проекте), иначе подтверждайте письмо или входите по коду.
4. Project Settings → API Keys: скопируйте **Project URL** (`https://<ref>.supabase.co`) и
   **Publishable key** (`sb_publishable_…`; или legacy `anon` ключ). Ключ `secret`/`service_role` не нужен.
5. Проверьте, что `<ref>` **не** `eravzmmusvdtsqsxplij`.

## 3. Миграции 1–7 в тестовом проекте

SQL Editor → New query. По очереди откройте файлы из `supabase/migrations/` (в репозитории, ветка
`stage-1-reliability-security`), вставьте содержимое целиком и нажмите Run. Порядок строго такой:

| № | Файл |
|---|---|
| 1 | `20261111100000_init_schema.sql` |
| 2 | `20261111100100_seed_badges_and_games.sql` |
| 3 | `20261120100000_real_games.sql` |
| 4 | `20261120120000_mini_old_games_caps.sql` |
| 5 | `20261125100000_notifications.sql` |
| 6 | `20261125100100_reviews_and_catalog.sql` |
| 7 | `20261201100000_stage1_reliability_security.sql` |

Каждый шаг должен закончиться «Success. No rows returned» (NOTICE допустимы).
Хотите сначала проверить хаб на «старом» сервере (fallback ingest_batch, без батчей)? Примените только 1–6, пройдите
сценарии раздела 7, затем примените 7 и повторите. После 7 можно выполнить
`supabase/procedures/stage1/03_verify.sql` — он только читает и должен закончиться без ошибок.

## 4. Скачать готовую сборку из CI и установить в тестовый vault

CI публикует тестовую сборку только после успешной сборки, линта и всех тестов. В ZIP лежат **только** три файла
плагина: `main.js`, `manifest.json`, `styles.css`. Никаких `data.json`, ключей и пользовательских настроек.

1. Войдите в GitHub (без входа ссылка на артефакт не работает) и откройте PR:
   https://github.com/NOMBER/ObsiGama/pull/1 → вкладка **Checks**.
2. Слева выберите успешный запуск CI (зелёная галочка) для нужного коммита. Можно и через вкладку **Actions** →
   workflow **CI** → запуск с зелёной галочкой на коммите PR.
3. На странице запуска внизу раздел **Artifacts** → нажмите `obsigama-test-build-<короткий SHA>` → скачается ZIP.
   Короткий SHA в имени — это коммит PR, из которого собрана сборка; сверьте его с последним коммитом PR.
4. Это ZIP-архив GitHub: в Проводнике правый клик → «Извлечь все…». Внутри ровно три файла: `main.js`,
   `manifest.json`, `styles.css`.
5. Срок хранения: GitHub по умолчанию хранит артефакты 90 дней. Если артефакта уже нет, откройте более свежий
   успешный запуск CI или перезапустите CI на PR.
6. Закройте Obsidian (или отключите плагин).
7. Создайте папку `C:\ObsiGama-TEST\.obsidian\plugins\obsigama\` (папка `.obsidian` скрытая: в Проводнике
   «Вид → Показать → Скрытые элементы»).
8. Скопируйте туда три файла: `main.js`, `manifest.json`, `styles.css` (без вложенной папки). Id плагина —
   `obsigama`, имя в списке — «GAMA Hub».
9. Откройте vault → Settings → Community plugins → включите «GAMA Hub».

## 5. Подключение к тестовому серверу

Settings → GAMA Hub → «Advanced: custom server»:

1. «Supabase project URL» = URL тестового проекта.
2. «Supabase publishable (anon) key» = publishable ключ.
3. «Apply server settings». Строка «Server in use» должна показать ваш тестовый проект.
4. Откройте хаб (иконка в ленте или команда «Open ObsiGama») → Create account (A) → войдите.
   Каталог должен показать HELLVAULT и Mini Old Games (из миграций 2–4).

## 6. Игры

**Совместимость с текущими релизами (SDK 0.1.x).** Settings → Community plugins → Browse:
установите HELLVAULT (`vault-shards`) и Mini Old Games (`good-old-games`) и включите их.

**Сценарии синхронизации SDK 0.2.0** (неназначенные результаты, A/B гонка) требуют сборки игры с SDK из PR.
Репозитории игр не меняем; сборку делаем локально и никуда не отправляем:

```powershell
git clone https://github.com/NOMBER/HELLVAULT C:\tmp\HELLVAULT
Copy-Item -Recurse -Force <путь к ObsiGama>\packages\sdk\src\* C:\tmp\HELLVAULT\src\obsigama\sdk\
cd C:\tmp\HELLVAULT; npm ci; npm run build
```

Затем скопируйте `main.js`, `manifest.json`, `styles.css` игры в `C:\ObsiGama-TEST\.obsidian\plugins\vault-shards\`
(для Mini Old Games — то же с папкой `good-old-games`). После теста удалите `C:\tmp\…`.

## 7. Сценарии (из `docs/TESTING.md`)

Отмечайте ✅/❌ и при ошибке сохраняйте консоль (Ctrl+Shift+I → Console → правый клик → Save as…).

1. **Хаб**: каталог, библиотека, друзья, профиль, страница игры с отзывами («Show more»).
2. **Подключение игры**: в игре «Connect to ObsiGama» → в диалоге хаба «Allow» → сыграйте забег →
   в библиотеке хаба выросли runs и статистика.
3. **Офлайн**: выключите «Online / sync» → хаб показывает «On this device», Play работает. Сыграйте 3 забега,
   включите обратно → забеги пришли **ровно один раз** (см. SQL в разделе 8).
4. **Пауза синхронизации**: в custom server вставьте только URL без ключа → Apply → уведомление, баннер
   «Game sync is paused»; забег **не** отправляется (в игре статус «not configured»). Кнопка
   «Sync to the built-in server» → диалог. **В тестовом прогоне нажмите «Отмена»**: подтверждение отправит
   результаты на встроенный (production) сервер. Верните URL и ключ тестового проекта → Apply → забег уходит в
   тестовый проект. Измените поле ещё раз → снова пауза.
5. **Смена аккаунта (неназначенные результаты)**: игра подключена к A → Sign out → войти как B → сыграть забег:
   в настройках игры «1+ not assigned to an account», ничего не отправлено ни A, ни B. Вернуться в A: по-прежнему
   не отправлено. «Add to @A» → пришло один раз.
6. **Гонка A/B (замечание ревью t60u)**. Цель: результаты A никогда не уходят с авторизацией B.
   1. Подключите игру (сборка SDK 0.2.0) и в A, и в B (в обоих аккаунтах «Allow»).
   2. Сделайте отправку медленной — **только в тестовом проекте**, SQL Editor:
      ```sql
      create or replace function public.test_slow_ingest() returns trigger language plpgsql as
      $$ begin perform pg_sleep(5); return new; end $$;
      create trigger test_slow_ingest before insert on public.ingest_log
        for each row execute function public.test_slow_ingest();
      ```
   3. Под A сыграйте забег и сразу (в течение 5 секунд) Sign out → войдите как B.
   4. Ожидание: забег засчитан A один раз; у B ничего нет (SQL ниже). В игре под B забег A не отправляется;
      после возврата в A он не отправляется повторно.
   5. (Дополнительно, необязательно.) Повторите с переключением на **другой сервер** во время отправки: поменяйте
      URL/ключ на второй тестовый проект → Apply. На Free-плане production уже занимает одно из двух мест, поэтому
      для второго тестового проекта нужно сначала поставить на паузу первый тестовый проект (или апгрейд плана).
      Для основной ручной проверки этот шаг не нужен. Ожидание: забег A не уходит на новый
      сервер (там тот же e-mail — это другой аккаунт). Не используйте для этого встроенный (production) сервер.
   6. Обязательно удалите замедление:
      ```sql
      drop trigger if exists test_slow_ingest on public.ingest_log;
      drop function if exists public.test_slow_ingest();
      ```
   Точные моменты гонки (между сохранением состояния и отправкой, между v2 и v1 запросом, потерянный ответ)
   проверяются автоматическими тестами: `packages/sdk/test/account-race.test.ts`, `test/ingest-pin.test.ts`.
7. **Отзывы (после миграции 7)**: профиль «friends only», напишите отзыв; из аккаунта не-друга и без входа он скрыт
   и не учтён в счётчике; у друга виден; «Show my game reviews to everyone» → виден всем.
8. **Выход**: хаб возвращается в каталог без входа; быстрые переключения аккаунтов во время загрузки
   колокольчика — уведомления чужого аккаунта не появляются.
9. **Версии Obsidian**: настройки и диалоги на 1.8.7 и на последней версии.
10. **Меню аккаунта и выход (ревью t62u)**. Войдите как A. В шапке справа ник со стрелкой `@alice ⌄`:
    1. Нажмите на ник: меню «Signed in as @alice», «My profile», «Switch account (sign out, then sign in)», «Sign out».
    2. «Sign out»: хаб показывает каталог без входа, пропали колокольчик и ник, появилась кнопка «Sign in».
       Всплывающее сообщение: игры и сохранения не тронуты, новые результаты ждут на устройстве.
       Откройте «Sign in»: поля email и пароль **пустые** (ничего от A). Вкладки Library/Friends/Profile без входа
       открывают форму входа, чужих данных на экране нет.
    3. В игре (SDK 0.2.0) сыграйте забег: статус «not assigned to an account», ничего не отправлено (SQL из раздела 8).
    4. «Switch account…» из меню: выход + форма входа; войдите как B: видны только данные B (библиотека, друзья,
       уведомления), у B нет забегов A.
    5. A → Sign out → B → Sign out → A: у A на месте достижения и статистика, забеги, сыгранные «без аккаунта»,
       остаются «not assigned» до явного «Add to @alice». У B ничего не появилось.
    6. **Перезапуск Obsidian** (полностью закрыть и открыть) в трёх состояниях: вошли как B (B остаётся), после
       Sign out (никто не вошёл, форма пустая), после выхода при выключенной сети / «Online / sync» выключен →
       включить: выход не откатывается.
    7. Файл `data.json` плагина (`.obsidian/plugins/obsigama/data.json`) после Sign out не содержит `access_token`
       (можно открыть блокнотом; **не публикуйте его содержимое**).
11. **Регистрация при включённом подтверждении email** (в тестовом проекте: Authentication → Sign In / Providers →
    Email → включить «Confirm email»). Войдите как A, затем нажмите ник → «Switch account» → вкладка «Create account»,
    введите новый email, ник и пароль → «Create account»:
    - показано предупреждение «Almost there: confirm your email… You are not signed in yet», вы **не** вошли ни как A,
      ни как новый аккаунт (A вышел сразу при регистрации: так задумано, чтобы не показывать A вместо нового);
    - поле пароля пустое, email подставлен, вкладка «Sign in»;
    - до подтверждения вход даёт ошибку; после перехода по ссылке из письма «Sign in» входит в новый аккаунт;
    - повторная регистрация уже существующего email сообщает «This email is already registered. Sign in instead.»
    Если «Confirm email» выключен, новый аккаунт входит сразу, и хаб показывает его ник.

## 8. Проверка в базе (SQL Editor тестового проекта)

```sql
-- кто сколько забегов получил
select p.username, l.game_id, l.runs, l.playtime_ms
from public.user_library l join public.profiles p on p.id = l.user_id order by 1, 2;

-- последние принятые события (idem уникален на пользователя: повтор = дубликат, не второй учёт)
select p.username, i.game_id, i.idem, i.status, i.received_at
from public.ingest_log i join public.profiles p on p.id = i.user_id
order by i.received_at desc limit 30;
```

## 9. После проверки

- Отключите или удалите тестовый проект Supabase (Project Settings → General → Pause/Delete), если он больше не нужен.
- Тестовый vault можно удалить целиком. Рабочий vault не затрагивался.
- Результаты (✅/❌, версия Obsidian, скриншоты/консоль) напишите в PR #1.
