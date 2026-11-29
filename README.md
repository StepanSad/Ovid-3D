<p align="center">
  <img src="public/android-chrome-192x192.png" alt="Ovid Reader" width="112"/>
</p>

<h1 align="center">Ovid Reader</h1>

<p align="center">
  <b>A cozy desktop book reader for Windows</b><br/>
  Your library on a 3D wooden bookshelf · books that open on a desk and turn their pages in 3D
</p>

<p align="center">
  <a href="../../releases/latest"><img alt="Download for Windows 10/11" src="https://img.shields.io/badge/Download-Windows%2010%2F11-8a3a26?style=for-the-badge"/></a>
</p>

<p align="center">
  <img alt="Formats" src="https://img.shields.io/badge/formats-EPUB%20%C2%B7%20PDF%20%C2%B7%20FB2%20%C2%B7%20MOBI%20%C2%B7%20DOCX%20%C2%B7%20CBZ-2b241a"/>
  <img alt="Works offline" src="https://img.shields.io/badge/works-offline-4a6b3a"/>
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"/>
</p>

<p align="center">
  <img src="screenshots/reading.jpg" alt="A book open on the desk: Alice's Adventures in Wonderland, chapter one" width="780"/>
</p>

<p align="center">
  <img width="2559" height="1385" alt="Expand, organize, and customize your own shelf with wallpapers" src="https://github.com/user-attachments/assets/74b7b43e-8d71-404d-a118-ed232df2e4c4"/>
  <img width="454" height="453" alt="A wide variety of wallpapers to personalize your cozy space" src="https://github.com/user-attachments/assets/7414c842-9b31-4837-b69c-341e62a6306a" />

</p>

<p align="center"><sub>Books in the screenshots are public-domain classics from Project Gutenberg.</sub></p>

<p align="center">
  <a href="#українською">Українською</a> · <a href="#english">English</a>
</p>

---

## Українською

**Ovid Reader** — затишна читалка для Windows 10/11. Ваша бібліотека стоїть на дерев'яній 3D-полиці, а відкрита книжка лягає на стіл розворотом і гортається, як справжня. Усе працює без інтернету.

### Що вміє

- **3D-шафа з широкими полицями.** Шафу можна розтягнути за бічну стінку чи кришку (ширше — довші полиці, вище — більше полиць), поставити перегородки там, де потрібно, і підписати кожну секцію на латунній табличці. Зміни робляться затисканням мишею з круглим прогресом, тож випадкове клацання нічого не зіпсує.
- **Кімната довкола.** Стіна з 15 варіантами шпалер (дамаск, лілеї, смуги, ар-деко, цегла…), плінтус і дерев'яна підлога.
- **Ваші книжки.** Перетягуйте книжки між полицями й секціями, обирайте колір палітурки й зрізу сторінок, ставте власні обкладинки, міняйте тему шафи.
- **Читання за столом.** Розворот на дві сторінки, гортання в 3D, закладка зі змістом. Програма пам'ятає, де ви зупинилися.
- **Пошук у книжці (Ctrl+F).** Збіги з уривками й номерами сторінок, а на папері — маркер. Стрічка «↩ НАЗАД» повертає туди, де ви читали.
- **Клавіші й жести (F1).** Довідка, де кожну дію показано маленькою анімацією. Панель інструментів під книжкою ховається сама: ↑ — показати, ↓ — сховати.
- **Друкарська верстка.** Переноси слів, курсив і напівжирний, примітки внизу сторінки, титули й ілюстрації на всю сторінку.
- **Майже будь-які книжки:** EPUB, PDF, FB2, MOBI/AZW3, TXT, HTML, DOCX і CBZ.
- **Без інтернету.** Шрифти вбудовані, книжки зберігаються лише на вашому комп'ютері.
- **Оновлення.** Програма сама скаже, коли вийде нова версія, а завантажить її тільки з вашого дозволу.
- Інтерфейс українською та англійською.

### Встановлення

1. Завантажте `Ovid-Reader-Setup-<версія>.exe` зі сторінки [Releases](../../releases/latest) і запустіть. Права адміністратора не потрібні.
2. Інсталятор поки без цифрового підпису, тож Windows SmartScreen може написати «Windows захистив ваш ПК». Натисніть «Докладніше» → «Все одно виконати».

Нові версії з'являються на сторінці «Про програму» (кнопка «?» на полиці → «Про програму»): там є кнопки «Завантажити» та «Перезапустити й оновити». Коли оновлення знайдено, на кнопці «?» світиться золота крапка.

### Для розробників

Потрібні Node.js 26 LTS або новіший (з npm 11.20+: зі старішим npm `npm ci` вважає `package-lock.json` неповним).

```powershell
git clone https://github.com/StepanSad/Ovid-3D.git
cd Ovid-3D
npm ci
npm run electron:dev     # режим розробки: React на :3000 і вікно Electron (або run.bat)
npm test                 # юніт-тести
npm run typecheck        # перевірка типів
npm run electron:build   # інсталятор у release\
```

Якщо `electron-builder` на Windows скаржиться на `symbolic link`, увімкніть «Режим розробника» в налаштуваннях Windows або запустіть термінал від імені адміністратора.

**Як випустити нову версію:**

1. Змініть `version` у `package.json` і закомітьте.
2. Поставте тег і запуште його: `git tag v1.2.3` → `git push origin v1.2.3`.
3. GitHub Actions («Release») збере інсталятор і прикріпить `Ovid-Reader-Setup-1.2.3.exe` та `latest.yml` до **чернетки** випуску.
4. Відкрийте **саме цю чернетку** (олівець на записі з позначкою Draft, а не «Draft a new release»), додайте опис і натисніть **Publish release**. Встановлені програми запропонують оновлення.

### Подяки та ліцензія

Ovid Reader створено на основі [OVID](https://github.com/GabrielDrapor/ovid) — двомовної читалки з відкритим кодом від GabrielDrapor. Розробник цієї версії: **Stepanaske**, зв'язок: Telegram [@stepanaske](https://t.me/stepanaske).

Ліцензія MIT. Оригінальну ліцензію OVID збережено без змін у файлі [LICENSE](LICENSE).

---

## English

**Ovid Reader** is a cozy book reader for Windows 10/11. Your library stands on a wooden 3D bookshelf; an opened book lies on a desk as a two-page spread and turns its pages like a real one. Everything works offline.

### Features

- **3D bookcase with wide shelves.** Stretch it by a side or the top (wider means longer shelves, taller means more shelves), put dividers wherever you need them and name every section on a brass plaque. Changes take a press-and-hold with a round progress ring, so a stray click never changes anything.
- **A room around it.** A wall with 15 wallpapers to choose from (damask, fleur-de-lis, stripes, art deco, brick…), a skirting board and a wooden floor.
- **Your books.** Drag books between shelves and sections, pick the binding and page-edge colours, set your own covers, switch the bookcase theme.
- **Reading at the desk.** Two-page spread, 3D page turning, a contents bookmark. The app remembers where you stopped.
- **Search in the book (Ctrl+F).** Matches with snippets and page numbers, and a highlighter mark right on the paper. The «↩ BACK» ribbon takes you back to where you were reading.
- **Keys and gestures (F1).** A guide that shows every action as a small animation. The tools panel under the book hides by itself: ↑ shows it, ↓ hides it.
- **Print-like typesetting.** Hyphenation, italics and bold, footnotes at the bottom of the page, full-page title pages and illustrations.
- **Almost any book:** EPUB, PDF, FB2, MOBI/AZW3, TXT, HTML, DOCX and CBZ.
- **Offline.** Fonts are built in, books stay on your computer only.
- **Updates.** The app tells you when a new version is out and downloads it only with your consent.
- Ukrainian and English interface.

### Install

1. Download `Ovid-Reader-Setup-<version>.exe` from [Releases](../../releases/latest) and run it. No administrator rights needed.
2. The installer is not code-signed yet, so Windows SmartScreen may say “Windows protected your PC”. Click “More info” → “Run anyway”.

New versions show up on the About page (the “?” button on the shelf → “About”) with “Download” and “Restart and update” buttons; a gold dot on the “?” button tells you an update has been found.

### For developers

Node.js 26 LTS or newer is required (with npm 11.20+: an older npm considers `package-lock.json` incomplete and `npm ci` fails).

```powershell
git clone https://github.com/StepanSad/Ovid-3D.git
cd Ovid-3D
npm ci
npm run electron:dev     # development: React on :3000 plus an Electron window (or run.bat)
npm test                 # unit tests
npm run typecheck        # type check
npm run electron:build   # installer in release\
```

If `electron-builder` complains about a `symbolic link` on Windows, turn on Developer Mode in Windows settings or run the terminal as administrator.

**Releasing a new version:**

1. Bump `version` in `package.json` and commit.
2. Tag and push: `git tag v1.2.3` → `git push origin v1.2.3`.
3. GitHub Actions (“Release”) builds the installer and attaches `Ovid-Reader-Setup-1.2.3.exe` and `latest.yml` to a **draft** release.
4. Open **that draft** (the pencil on the entry marked Draft, not "Draft a new release"), add notes and press **Publish release**. Installed apps will offer the update.

### Credits and license

Ovid Reader is built on [OVID](https://github.com/GabrielDrapor/ovid), an open-source bilingual reader by GabrielDrapor. Developer of this version: **Stepanaske**, contact: Telegram [@stepanaske](https://t.me/stepanaske).

MIT license. The original OVID license is kept unchanged in [LICENSE](LICENSE).
