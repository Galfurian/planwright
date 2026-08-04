# estate — floor0

_Coordinates identify zero-based cell centers. The origin `(0, 0)` is the top-left; X increases right/east and Y increases down/south. Distances are straight-line estimates._

```text
┌──────────┬────────┐
│   (A)    │        │    s
│  LIVING  #  WEST  │
│   ROOM   │GALLERY │
│          │        │
└──────────┴────────┘


 SOUTH ENTRANCE

 ┌──────┐
 │(WW1) │
 │FORGE │
 └──────┘
```

## Rooms

### LIVING ROOM

- **Identifier:** A
- **Position:** top-left x=0, y=0; center x=5.5, y=2.5
- **Bounds (inclusive):** x=0–11, y=0–5
- **Total size:** 12 × 6 tiles
- **Interior size:** 10 × 4 tiles
- **Total area:** 72 tiles²
- **Interior area:** 40 tiles²
- **Doors:** 1
- **Wall style:** Single line

The formal gathering room: hearth, sofa.
Margaret's chair.

### WEST GALLERY

- **Position:** top-left x=11, y=0; center x=15.5, y=2.5
- **Bounds (inclusive):** x=11–20, y=0–5
- **Total size:** 10 × 6 tiles
- **Interior size:** 8 × 4 tiles
- **Total area:** 60 tiles²
- **Interior area:** 32 tiles²
- **Doors:** 0
- **Wall style:** Single line

## WEST WING

The working wing.

### FORGE

- **Identifier:** WW1
- **Position:** top-left x=1, y=10; center x=4.5, y=11.5
- **Bounds (inclusive):** x=1–8, y=10–13
- **Total size:** 8 × 4 tiles
- **Interior size:** 6 × 2 tiles
- **Total area:** 32 tiles²
- **Interior area:** 12 tiles²
- **Doors:** 0
- **Wall style:** Single line
