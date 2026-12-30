# Print Tracker v1 prompt (Claude Code) — Dec 30, 2026
Drive folder: G:\My Drive\print-tracker (id 1hcDUVYD9hMjsfLodVF4qZAD7Dnsf5-tY)

```
You are running in my project folder (G:\My Drive\print-tracker), which syncs to Google Drive. Save every file directly into this folder; don't paste code into chat for me to copy.

Build a small Windows-friendly program to track 3D-printed products I make for work. Make it a single-page web app (one index.html plus a small js/css folder, no server, no build step) that opens in Chrome or Edge by double-clicking index.html.

Data: use the File System Access API so the user picks a "Library" folder once (remember it with IndexedDB). Each product is its own subfolder: product.json + its STL file(s). That way I can zip or share the Library folder (or keep it on Google Drive) and someone else can open the same products. Also add Export/Import of a single product as a .zip.

Features:
1. Product list (cards or table) with name, thumbnail of the STL, filament used, cost per item, and a big "Done" counter with + and − buttons (+ adds one finished item, logged with date/time).
2. "+ New product" button: name, notes/print settings (printer, filament type/colour, layer height, infill, supports, plate), filament grams per item, print time per item, and attach one or more STL files.
3. Costs: settings for filament price per kg (per filament type) and optional electricity cost per hour. Each product also has an editable material-cost list for extra parts (e.g. magnets, screws, paint, packaging: name, cost each, qty per item) plus a manual override for material cost per item. Each product shows filament cost + other materials = cost per item, total cost for all done, and optional sell price + profit.
4. STL viewer: built-in 3D preview (three.js + STLLoader from a CDN) that you can rotate/zoom, and an auto-generated thumbnail saved with the product.
5. History: per product, a log of each + click (date, qty) and totals for today/week/month; an overall dashboard with total items made, filament used (g/kg) and total cost.
6. Search/filter and sort by name, most made, or cost.
7. Export totals to CSV.
Keep it clean and simple with big buttons, light theme, and clear commented code so I can extend it. When done, tell me how to open it and how someone else uses the same Library.
```

## Add-on: Bambu Lab PLA catalogue (Chris, Dec 30)
```
Add a filament catalogue preloaded with every Bambu Lab PLA line and colour (PLA Basic, Matte, Silk/Silk+, Silk Multi-Color, Sparkle, Metal, Marble, Galaxy, Glow, Wood, Translucent, Tough/Tough+, PLA-CF, Aero, and any others currently sold). Look up the current list, colour names, hex colours, spool weights and Canadian prices from Bambu Lab's official Canadian store (ca.store.bambulab.com) and save them in filaments.json in this folder, with the source URL and the date you checked. In the app, each product picks its filament from this catalogue (searchable dropdown with a colour swatch); cost per gram comes from the price ÷ spool weight. Keep every entry editable so I can update prices or add my own filaments, and mark any price you couldn't confirm as "check".
```
