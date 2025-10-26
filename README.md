# NYC Battleship for Mobile

A web-based Battleship-style game themed for NYC. Now optimized for mobile:
- Placement screen uses Pointer Events for touch drag-and-drop.
- Responsive layout with adaptive grid sizes for small screens.

## Getting Started

Serve locally (recommended):

```bash
python3 -m http.server 8000
# Visit http://localhost:8000
```

## Mobile Testing

- On same Wi‑Fi: open `http://YOUR_MAC_IP:PORT` on your phone.
- Or scan a QR code with your phone camera pointing to the URL.

Screen 2 (Placement):
- Tap to place a vehicle on empty cells.
- Tap a placed vehicle to select, drag to move, release to drop.
- Tap Rotate to change orientation, then drag again.

Screen 3 (Battle):
- Dialpad and grid stack neatly on phones; buttons sized for touch.
- Input via keypad or keyboard; Submit/Backspace supported.

## Tech

- Vanilla JS (no frameworks)
- CSS with responsive variables and media queries
- Pointer Events for cross‑platform interactions

## Development Notes

- Desktop experience unchanged (same sizes as before).
- Board and cells use `touch-action: none` to prevent scrolling during drag.
