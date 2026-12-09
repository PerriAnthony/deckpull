# DeckPull

A phone-first web app for the physical side of a Magic: The Gathering collection.

- Every copy of a card lives in exactly one place: a storage box, a binder or a deckbox.
- Import decks from a Moxfield text export, and import your collection from a ManaBox CSV export (binders become binders, decks become deckboxes, set/foil/condition/price paid are kept).
- Pick a deck for commander night and get a pull list grouped by box, including cards borrowed from other decks, cards to put back, and cards you don't own. Confirm the swaps and every box updates.
- Deck building: main, sideboard and maybeboard, format legality and color-identity checks, mana curve and color stats, test hands with mulligans, EDHREC link, export as text, MTG Arena text or a share link.
- Search the whole collection with filters or words like `t:creature o:"draw a card" usd>5 tag:trade is:free f:commander`, save searches, or search all of Scryfall.
- Collection details: condition, language, foil, proxy, signed and altered per copy, tags, wishlist.
- Prices from TCGplayer, Cardmarket or Cardhoarder (via Scryfall), shown in USD, CAD, EUR, GBP or AUD.
- Card scanner: reads the set code and number (or the name) off a card with the camera, using Tesseract.js on the phone.
- Card photos, types, mana costs and market prices come from the [Scryfall API](https://scryfall.com/docs/api) and are cached on the phone.
- Staples tray: mark one box as the shared tray (box Settings). Pull lists take cards from it first, staples go back to it, and its page shows staples that are out in decks and cards in 3 or more decks worth moving in.
- Game night (`#night`): pick several decks and get one walk through your boxes. No chosen deck gives up a card another needs, and cards the decks fight over are flagged.
- After the game (`#return`, from Game night or the tray): scan each card and the app says TRAY (it goes back to the staples tray, moved at once, with undo) or STAYS (it remains in its deck). A list sends a whole deck's staples back without scanning.
- Box order (Settings): say how your boxes are organized (colour, letter, set, type, rarity). Pull lists go through each storage box in that order with section headers and tell you when a section is done.
- Card sorter (`#sorter`): pull a deck's cards out of a box, or scan a pile of cards into a box, one card at a time under a fixed camera. Works by hand with no hardware, or drives a keep/return sorter over USB (Web Serial, Chrome or Edge on a computer) using one JSON command per line: `{"feeder":true}` and `{"route":{"module":1,"direction":"left"}}`.
- Changing a deck's list shows what came in and out and the swaps that make the deckbox match; confirm them and every box updates.
- Works offline: the app opens from the saved copy at once and refreshes in the background. Card details are re-read weekly when prices come from Card Kingdom.
- 3D printed labels: any box can download a raised QR tile as an STL (25 to 60 mm) for a two-colour print.
- Each box gets a QR label. Scan it in the app (Scan tab) or with the phone camera to open that box; a deckbox shows what its deck is missing.

## Running it

It is a static site with no build step. Serve the folder over HTTPS (GitHub Pages works) and open it on a phone. "Add to Home Screen" installs it as an app.

For local testing: `python3 -m http.server 8000` and open http://localhost:8000.

## Data

Everything is stored in the browser's IndexedDB on the device. Use **Boxes → Backup and reset → Save backup** to export a JSON file, and **Restore backup** to load it on another device. Accounts and cloud sync are a later step.

## Third-party code

- `vendor/qrcode.js`: qrcode-generator 1.4.4 by Kazuhiko Arase, MIT license.
- `vendor/tesseract/`: Tesseract.js 5.1.1 and tesseract.js-core (Apache-2.0) with the English LSTM model from @tesseract.js-data/eng (MIT).
- `vendor/jsQR.js`: jsQR 1.4.0 by Cosmo Wolfe, Apache-2.0 license (only loaded when the browser has no built-in QR detector).

Card data and images are provided by Scryfall. DeckPull is unofficial Fan Content permitted under the Wizards of the Coast Fan Content Policy and is not approved or endorsed by Wizards.

## Sync between devices

Sign in under Settings to keep the collection the same on every phone and computer. Data is stored in Supabase (`config.js` holds the project URL and publishable key). Run `supabase/setup.sql` once in the Supabase SQL editor: it creates the `docs` table, where each account can only read and write its own rows. Each box, deck, wishlist and settings doc is one row, and the most recent change wins.
