LAYER LIST
==========

WINDOWS PROGRAM
  Run Layer-List-Setup.exe once. It puts a Layer List icon on the desktop
  and in the Start menu, and works without internet or a browser.
  To remove it: Windows Settings > Apps > Layer List. The Library stays.
  Its code is in the desktop folder. To build it on a computer with Node.js:
  open the desktop folder in a terminal, run "npm install", "npm run dist".

  The rest of this file is about the browser version, which has the same
  screens and can open the same Library.

OPEN IT
  Double-click index.html. It needs Google Chrome or Microsoft Edge.
  If another browser opens: right-click index.html > Open with > Chrome or Edge.
  The first time, click "Choose Library folder" and pick or make a folder.
  After that, click "Open" and allow the browser to use the folder.

SHARE IT
  The person needs two things: this app folder and the Library folder.
  - Google Drive: share both. They open index.html on their own computer
    (Google Drive for desktop must be installed) and pick the shared Library.
    They need Editor access to press + or change anything.
  - Zip: zip the app folder and the Library, send them, and let them unzip first.
  - One product: open it > Export .zip. They click Import .zip.

  Two people can use one Library. Let Google Drive finish syncing between
  the two: if both change the SAME product before it has synced, Drive can keep
  only one version of that product.json or make a second copy of it.
  "Refresh" reads the folder again.

WHAT IS IN THE LIBRARY
  Library/settings.json              electricity, currency
  Library/fairs.json                 fairs, their costs and packing lists
  Library/rolls.json                 filament rolls you have
  Library/blanks.json                blank shirts: price, sizes, how many you have
  Library/orders.json                custom orders, with your customers' names
  Library/filaments.json             filament catalogue with prices and weights
  Library/<product>/product.json     details, extra materials, history, sales
  Library/<product>/*.stl .3mf .step the 3D files
  Library/<product>/thumbnail.png    picture made by the app, or the design of a shirt
  Renaming a product in the app does not rename its folder.

FILAMENT CATALOGUE
  filaments.json next to this file is the starting list: every Bambu Lab PLA on
  the Canadian store on 2026-12-30, with sources. A new Library gets its own
  copy, and the Filaments page changes that copy. To start over, delete
  Library/filaments.json and press Refresh.

INTERNET
  Only the 3D preview and new thumbnails need internet (three.js, and
  occt-import-js for STEP files, from a CDN).

THE CODE
  index.html       page frame and the three.js version
  css/style.css    colours and layout (colours are at the top)
  css/fonts        Fredoka and Nunito (free, SIL Open Font License)
  js/util.js       formatting, file names, messages, pop-ups
  js/zip.js        make and read .zip files
  js/catalog.js    filament catalogue and the box to pick from it
  js/catalog-default.js  the starting catalogue
  js/library.js    everything that reads or writes the Library folder
  js/costs.js      all the sums, day/week/month totals, the CSV
  js/model-files.js  reads STL, 3MF and STEP files
  js/viewer.js     3D preview and thumbnails
  js/views.js      the HTML of every screen
  js/sales.js      stock, the Sell screen, cards, PayPal codes and the Sales screen
  js/fairs.js      craft fairs: packing list, results, counting what came home
  js/rolls.js      filament rolls: how much is left, low warnings, weighing
  js/clothes.js    clothing: designs, sizes, blank shirts, drawn shirts
  js/orders.js     custom orders, from asked to handed over
  js/guide.js      welcome guide: the steps for a new user
  js/examples.js   three toys to try the app with
  js/qrcode.js     makes QR codes (by Kazuhiko Arase, MIT licence)
  js/app.js        screen switching and what each button does

  To add another price next to Retail and Kids pack: add a line to
  PRICE_OPTIONS at the top of costs.js.
  To add a field to products: add it to normalizeProduct() in library.js,
  to form() and detail() in views.js, and to readForm() in app.js.
