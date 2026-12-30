# Автоматическая синхронизация портфолио Crepitus Studio

Документация описывает устройство единого каталога портфолио, источники данных, локальный резерв и автоматическое обновление через GitHub Actions.

---

## 1. Архитектура

```text
Pinterest (CrepitusStudio, Armor, [Прочее])   Sketchfab (binndi999)
          │                                            │
  Pinterest API v5 (основной)                 Sketchfab Data API v3
  или публичный RSS доски (резерв)            (публичный, без ключа)
          └─────────────────────┬──────────────────────┘
                                ▼
                  scripts/sync_portfolio.py
                   (GitHub Actions раз в сутки)
                                │
                                ▼
        data/portfolio.json + data/featured.json + data/portfolio-data.js
                     + assets/portfolio/*.jpg
                                │
                                ▼
                 Crepitus Studio (GitHub Pages)
```

Главный принцип: **клиентская часть сайта не зависит от доступности API Pinterest или Sketchfab в момент визита пользователя.** Все метаданные и оптимизированные превью хранятся в репозитории, поэтому сайт загружается быстро и остаётся полностью работоспособным даже при сбоях внешних сервисов.

---

## 2. Единая структура данных

Конфигурация досок и аккаунтов находится в `data/boards.json`.  
Синхронизированный каталог сохраняется в `data/portfolio.json` (а также локальный резерв из 10 избранных работ в `data/featured.json` и JS-бандл `data/portfolio-data.js` для корректного локального просмотра через `file://`).

Формат элемента каталога:

```json
{
  "id": "pin-characters-e0426a0ce4",
  "title": "Модель персонажа #1",
  "category": "characters",
  "board": "CrepitusStudio",
  "description": "",
  "thumbnail": "assets/portfolio/pin-characters-e0426a0ce4.jpg",
  "remoteThumbnail": "https://i.pinimg.com/736x/...",
  "source": "pinterest",
  "sourceUrl": "https://www.pinterest.com/pin/...",
  "sketchfabUid": "",
  "featured": true
}
```

### Подключённые разделы (карусели)

1. **`characters` («Модели персонажей»)** — Pinterest-доска `CrepitusStudio` (`https://ru.pinterest.com/bildyboy/crepitusstudio/`).
2. **`armor` («Броня»)** — Pinterest-доска `Armor` (`https://ru.pinterest.com/bildyboy/armor/`).

На **Sketchfab** (`https://sketchfab.com/binndi999/models`) на сайте оставлена прямая ссылка (`"sketchfabSyncEnabled": false` в `data/boards.json`). При желании импорт моделей со Sketchfab и отложенный 3D-просмотрщик можно включить одной строкой (`"sketchfabSyncEnabled": true`).

### Как добавить третью доску Pinterest («Прочее»)

Откройте `data/boards.json` и добавьте новый объект в массив `boards`:

```json
{
  "key": "other",
  "title": "Прочее",
  "subtitle": "Предметы, техника, существа и другие работы",
  "pinterestSlug": "имя-доски-из-url",
  "pinterestBoardName": "НазваниеДоски",
  "pinterestBoardIdEnv": "PINTEREST_BOARD_OTHER_ID",
  "pinterestUrl": "https://ru.pinterest.com/bildyboy/имя-доски-из-url/"
}
```

После этого запустите workflow синхронизации вручную (или дождитесь суточного запуска).

### Как обновить рендеры в шапке-карусели

1. Положите новый рендер в папку `assets/hero/` (например, `assets/hero/hero-02.jpg`).
2. Добавьте запись в `data/hero.json`.
3. Выполните `python3 scripts/sync_portfolio.py --bundle-only` (или дождитесь следующего запуска GitHub Actions), чтобы обновился `data/portfolio-data.js`.

---

## 3. Подключение официального Pinterest API v5

Скрипт `scripts/sync_portfolio.py` поддерживает **два легальных режима работы с Pinterest**:

1. **Официальный Pinterest API v5 (рекомендуется для максимальной стабильности и пагинации свыше 25 пинов):**
   - Использует `GET https://api.pinterest.com/v5/boards/{board_id}/pins`.
   - Требуемые OAuth-права (scopes): `boards:read`, `pins:read`.
   - Срок действия Access Token — 30 дней; Refresh Token (continuous) — 60 дней и автоматически продлевается при использовании.
2. **Официальная публичная RSS-лента доски Pinterest (работает сразу без токенов):**
   - Использует `https://www.pinterest.com/{username}/{board_slug}.rss`.
   - Автоматически включается, если секреты Pinterest API v5 ещё не добавлены в GitHub Secrets.

### Шаги настройки Pinterest API v5

1. Перейдите в [Pinterest Developers](https://developers.pinterest.com/apps/) и создайте/откройте ваше приложение (можно использовать существующее приложение Bindi Shorts Studio, если ему выданы права `boards:read` и `pins:read`).
2. Пройдите OAuth 2.0 авторизацию с правами `boards:read,pins:read` и получите `refresh_token` (либо `access_token`).
3. Получите `board_id` ваших досок через `GET https://api.pinterest.com/v5/boards`.
4. Добавьте секреты в GitHub: **Settings → Secrets and variables → Actions → New repository secret**.

### Переменные окружения и GitHub Secrets

| Переменная / Secret | Обязательность | Назначение |
|---|---|---|
| `PINTEREST_APP_ID` | Для API v5 (refresh) | App ID приложения Pinterest |
| `PINTEREST_APP_SECRET` | Для API v5 (refresh) | App Secret приложения Pinterest |
| `PINTEREST_REFRESH_TOKEN` | Для API v5 (refresh) | OAuth2 Refresh Token (`boards:read,pins:read`) |
| `PINTEREST_ACCESS_TOKEN` | Альтернатива refresh | Прямой Access Token (если обновляется вручную) |
| `PINTEREST_BOARD_CHARACTERS_ID` | Для API v5 | ID доски `CrepitusStudio` |
| `PINTEREST_BOARD_ARMOR_ID` | Для API v5 | ID доски `Armor` |
| `PINTEREST_BOARD_OTHER_ID` | Опционально | ID будущей доски «Прочее» |

> **Безопасность:** никогда не храните токены в коде сайта, `data/*.json` или клиентском JavaScript. Скрипт не выводит значения секретов в логи GitHub Actions.

---

## 4. Интеграция со Sketchfab

- Используется официальный публичный API: `GET https://api.sketchfab.com/v3/models?user=binndi999` (авторизация не требуется).
- Превью моделей кешируются локально в `assets/portfolio/`.
- Интерактивный 3D-просмотрщик (`https://sketchfab.com/models/{uid}/embed`) загружается **отложенно** — только после явного нажатия кнопки «Открыть 3D-просмотр» внутри модального окна, и удаляется из DOM при закрытии окна. Одновременно не может быть загружено более одной 3D-сцены.

---

## 5. Расписание, ручной запуск и обработка ошибок

- **Workflow:** `.github/workflows/sync-portfolio.yml`
- **Расписание:** ежедневно в `06:00 UTC` (`cron: '0 6 * * *'`).
- **Ручной запуск:** вкладка **Actions → Sync Portfolio Catalog → Run workflow** в GitHub, либо локально командой:
  ```bash
  python3 scripts/sync_portfolio.py
  ```
- **Обработка ошибок:**
  - Если Pinterest API v5 вернёт ошибку, скрипт автоматически попробует публичный RSS доски.
  - Если и RSS, и API недоступны (например, временный таймаут или блокировка WAF), скрипт **сохраняет ранее синхронизированные работы этой доски** и не очищает `data/portfolio.json`.
  - Если Sketchfab временно недоступен, сохраняются ранее закешированные модели Sketchfab.
  - Если на клиенте не удалось загрузить `data/portfolio.json`, `portfolio.js` автоматически переключается на `data/featured.json` или встроенный резерв `data/portfolio-data.js`.
