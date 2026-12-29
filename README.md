# TinyASR API + MCP

Локальная расшифровка записей на русском (`ru`), английском (`en`) и украинском (`uk`). Можно отправить файл по HTTP или попросить OpenCode вызвать инструмент `transcribe_audio`. Результат — текст, по запросу — время начала и конца каждого слова в секундах.

Распознавание работает на CPU. После установки зависимостей и загрузки двух моделей интернет для него не нужен. Если в OpenCode выбран облачный провайдер, возвращённый инструментом **текст** может попасть в контекст облачной модели.

## 1. Подготовьте систему

Нужны Git, актуальный стабильный Rust с Cargo, системный линкер, FFmpeg и Node.js 22.12+ с npm (рекомендуется 24 LTS). Node.js используется для загрузки моделей и запуска MCP. Ядро TinyASR собирается вместе с API из `vendor/tinyasr`.

### Linux

Ubuntu / Debian:

```bash
sudo apt update
sudo apt install -y git curl build-essential ffmpeg
```

Fedora:

```bash
sudo dnf install git curl gcc gcc-c++ ffmpeg-free
```

Arch Linux:

```bash
sudo pacman -S --needed git curl base-devel ffmpeg nodejs npm
```

Установите [Node.js LTS](https://nodejs.org/en/download), если подходящей версии ещё нет. Для установки Rust через rustup:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
. "$HOME/.cargo/env"
```

### macOS

Установите инструменты разработчика командой `xcode-select --install`. Дождитесь установки. Затем через [Homebrew](https://brew.sh/):

```bash
brew install git ffmpeg node@24 rust
export PATH="$(brew --prefix node@24)/bin:$PATH"
```

Чтобы `node` был виден в новых терминалах, добавьте строку `export` в `~/.zshrc`.

### Windows 10/11 (PowerShell)

Установите [Build Tools for Visual Studio](https://visualstudio.microsoft.com/visual-cpp-build-tools/). Выберите «Разработка классических приложений на C++» с MSVC и Windows SDK. Затем:

```powershell
winget install -e --id Git.Git
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Gyan.FFmpeg
winget install -e --id Rustlang.Rustup
```

Откройте новое окно PowerShell. Если политика PowerShell блокирует `npm.ps1`, используйте `npm.cmd` во всех командах ниже. Для WSL пройдите установку целиком в Linux, включая запуск OpenCode.

## 2. Соберите проект на любой из трёх ОС

```sh
node -v
cargo -V
ffmpeg -version
git clone https://github.com/Oleger1000/tinyasr-api.git
cd tinyasr-api
node download-models.mjs
cargo build --release --locked
npm ci --prefix mcp
npm test --prefix mcp
```

Загрузчик распакует `en-ru-uk.tzf` и `silero_vad.onnx` в `models/`, проверит SHA-256 и при повторном запуске пропустит исправные файлы. Для одного HTTP API обе команды `npm` можно пропустить. Тест запускает MCP из временной папки, расшифровывает секунду тишины и проверяет отказ для неподдерживаемого языка. Для проверки именно новой сборки освободите порт 8765 перед тестом.

## 3. Подключите MCP к OpenCode 2

Запускать API вручную для этого не нужно. Из корня репозитория зарегистрируйте сервер для всех проектов:

**Linux / macOS**

```bash
opencode mcp add tinyasr --global -- node "$PWD/mcp/server.mjs"
opencode mcp list
```

**Windows (PowerShell)**

```powershell
opencode mcp add tinyasr --global -- node (Resolve-Path .\mcp\server.mjs).Path
opencode mcp list
```

Для подключения только к текущему проекту выполните команду без `--global` из нужного проекта, указав полный путь к скрипту. Если сервер `tinyasr` уже зарегистрирован, обновите путь в его конфигурации.

### Настройка через JSON и длинные записи

Вместо CLI можно добавить запись `tinyasr` в `mcp.servers` глобального `~/.config/opencode/opencode.json` или проектного `opencode.json`. Сохраните остальные настройки. Замените пример пути на свой. Для Windows подойдёт `C:/dev/tinyasr-api/mcp/server.mjs`, для macOS — `/Users/alex/tinyasr-api/mcp/server.mjs`.

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "tinyasr": {
        "type": "local",
        "command": ["node", "/home/alex/tinyasr-api/mcp/server.mjs"],
        "timeout": { "execution": 1950000 }
      }
    }
  }
}
```

`execution` задаётся в миллисекундах. Для длинных записей добавьте этот параметр и при регистрации через CLI, если стандартного времени ожидания OpenCode не хватает. Сам MCP ждёт до двух минут запуска API и до 30 минут ответа. OpenCode применяет изменения при сохранении; принудительное обновление — `/reload`. [Документация OpenCode по MCP](https://opencode.ai/docs/mcp-servers).

Проверка в чате OpenCode (подставьте существующий файл):

> Вызови transcribe_audio для `/home/alex/Audio/встреча.m4a`, язык ru, include_segments=true. Покажи первые пять слов с временем начала.

| Параметр | Значение |
| --- | --- |
| `file_path` | Обязательный абсолютный путь на компьютере, где работает MCP |
| `language` | `ru` по умолчанию, также `en` и `uk`. Выбирается один язык на запись |
| `include_segments` | `false` — текст; `true` — JSON с длительностью и словами |

При первом вызове MCP проверяет `/health` и при необходимости запускает бинарный файл из `target/release`. Через пять минут простоя или при закрытии MCP останавливает только запущенный им процесс. Если API запущен отдельно, он продолжит работать.

## 4. Используйте HTTP API отдельно

Запускайте из корня репозитория, чтобы API нашёл `models/`:

```sh
# Linux / macOS
./target/release/tinyasr-api
```

```powershell
# Windows
.\target\release\tinyasr-api.exe
```

В другом терминале выполните запросы (в PowerShell используйте `curl.exe`):

```sh
curl http://127.0.0.1:8765/health
curl -F "file=@meeting.mp3" "http://127.0.0.1:8765/v1/audio/transcriptions?language=ru"
```

`GET /health` возвращает `{"status":"ok","engine":"tinyasr","device":"cpu"}`. `POST /v1/audio/transcriptions` принимает multipart-поле `file`. Без `language` используется `ru`. Пример ответа:

```json
{
  "text": "Привет!",
  "language": "ru",
  "duration": 1.8,
  "segments": [{"text": "Привет!", "start": 0.2, "end": 0.9}]
}
```

Остановка — `Ctrl+C`. Сервер слушает только `127.0.0.1:8765`, авторизации нет. Оставьте его доступным только локально и обрабатывайте доверенные файлы. MCP имеет доступ к файлам от имени пользователя, который его запустил.

## Если что-то не работает

| Симптом | Что проверить |
| --- | --- |
| `spawn ... ENOENT` | Выполните `cargo build --release --locked` в корне. При нестандартном `CARGO_TARGET_DIR` используйте `--target-dir target`. |
| `Cannot start FFmpeg` или OpenCode не видит Node | Проверьте `ffmpeg -version` и `node -v` в окружении OpenCode. При необходимости укажите абсолютный путь к Node в `command` и полный `PATH` в `environment` сервера. |
| API завершился при запуске | Запустите его вручную из корня для просмотра ошибки. Повторите `node download-models.mjs`, проверьте доступ к `raw.githubusercontent.com` и свободен ли порт. |
| Ошибка загрузки или нехватка памяти | Весь HTTP-запрос ограничен 100 МиБ вместе с multipart-заголовками. FFmpeg декодирует запись целиком в память (16 кГц, моно, float32). Разделите длинный файл на части. |
| Пустой текст | Проверьте наличие речи, выбранный язык и поддержку кодека вашей сборкой FFmpeg. |

## Исходники и лицензия

[GPL-3.0-or-later](LICENSE). `src/main.rs` — HTTP API, `mcp/server.mjs` — сервер stdio. В `vendor/tinyasr` включены исходники, заголовки, Cargo.toml, README и лицензия [dkaraush/tinyasr, ревизия 39021c5](https://github.com/dkaraush/tinyasr/tree/39021c5372df3d311c9968583c60331e03ab097b) без изменений. Модели загружаются из той же ревизии. Сведения о лицензировании моделей, обучающих данных YODAS v3 и Silero VAD см. в [README библиотеки](vendor/tinyasr/README.md).
