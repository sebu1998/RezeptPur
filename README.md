# Rezept Pur

Safari-Web-Extension, die auf Rezeptseiten **nur das Wesentliche** zeigt: Bild,
Zutatenliste und Zubereitung – ohne Werbung, Cookie-Banner und endlose
Blog-Geschichten.

## Wie es funktioniert

Fast jede Rezeptseite liefert ihr Rezept als strukturierte Daten mit
(`schema.org/Recipe` als JSON-LD – damit es bei Google in der Rezeptsuche
auftaucht). Die Extension liest genau diese Daten aus und baut daraus eine
eigene, aufgeräumte Ansicht. Weil dabei die komplette Originalseite
übersprungen wird, sind Werbung & Co. automatisch weg – ein separater
Werbeblocker ist nicht nötig.

## Bedienung

- Auf einer erkannten Rezeptseite erscheint unten rechts der Button
  **„🍳 Nur das Rezept“**. Ein Klick öffnet die saubere Ansicht.
- Alternativ über das Symbol in der Safari-Symbolleiste → **„Auf dieser Seite öffnen“**.
- In der sauberen Ansicht:
  - **Zutaten abhaken** beim Einkaufen/Kochen
  - **Portionen** mit `−` / `+` hoch- und runterrechnen (Mengen passen sich an)
  - **Kopieren** (Zutaten + Zubereitung als Text)
  - **Drucken** (druck-/PDF-freundliche Ausgabe)
  - **✕** bzw. `Esc` schließt und zeigt wieder das Original.
- Im Popup lässt sich **„Saubere Ansicht automatisch öffnen“** aktivieren, dann
  geht die Ansicht ohne Klick auf.

## Projektstruktur

```
extension/        Quellcode der Web-Extension (das, was Safari lädt)
  manifest.json
  content.js      Erkennung + saubere Ansicht (Shadow DOM)
  popup.html/.css/.js
  icons/          per tools/generate_icons.py erzeugt
tools/
  generate_icons.py
build.sh          erzeugt das Xcode-/Safari-Projekt unter xcode/
xcode/            generiert (nicht von Hand bearbeiten)
```

## Bauen / Installieren

1. `./build.sh` erzeugt das Xcode-Projekt unter `xcode/` (und frische Icons).
2. `open xcode/*/*.xcodeproj`, dann in Xcode beide Targets (App + Extension) auf
   das eigene Team signieren (deine Apple-Developer-Team-ID) und mit ⌘R starten.
3. Safari ▸ Einstellungen ▸ Erweiterungen → „Rezept Pur“ aktivieren und der
   Extension Zugriff „Auf allen Websites“ erlauben.

> Nach reinen JS-/CSS-Änderungen NICHT erneut `build.sh` laufen lassen (das
> überschreibt `xcode/` und setzt das Signing zurück). Stattdessen die geänderten
> Dateien aus `extension/` nach
> `xcode/Rezept Pur/Rezept Pur Extension/Resources/` kopieren und in Xcode ⌘R.
