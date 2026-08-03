/**
 * The Brush's symbol palette: pure data, no DOM — a list of named
 * palettes, each a list of named groups, each a list of {char, title}
 * entries. `title` is shown as a tooltip on the (otherwise unlabeled,
 * icon-sized) palette button. A handful of raw box-drawing/shading sets
 * plus three themed map palettes (nature, dungeon, buildings) that
 * reuse many of the same glyphs for different roles.
 */

function sym(char, title) {
  return { char, title };
}

export const PAINT_PALETTES = [
  {
    name: 'Box Drawing (Single)',
    groups: [
      {
        name: null,
        symbols: [
          sym('─', 'Horizontal line'),
          sym('│', 'Vertical line'),
          sym('┌', 'Upper-left corner'),
          sym('┐', 'Upper-right corner'),
          sym('└', 'Lower-left corner'),
          sym('┘', 'Lower-right corner'),
          sym('├', 'Vertical and right'),
          sym('┤', 'Vertical and left'),
          sym('┬', 'Horizontal and down'),
          sym('┴', 'Horizontal and up'),
          sym('┼', 'Horizontal and vertical'),
          sym('╴', 'Left stub'),
          sym('╵', 'Up stub'),
          sym('╶', 'Right stub'),
          sym('╷', 'Down stub'),
        ],
      },
    ],
  },
  {
    name: 'Box Drawing (Heavy)',
    groups: [
      {
        name: null,
        symbols: [
          sym('━', 'Horizontal line (heavy)'),
          sym('┃', 'Vertical line (heavy)'),
          sym('┏', 'Upper-left corner (heavy)'),
          sym('┓', 'Upper-right corner (heavy)'),
          sym('┗', 'Lower-left corner (heavy)'),
          sym('┛', 'Lower-right corner (heavy)'),
          sym('┣', 'Vertical and right (heavy)'),
          sym('┫', 'Vertical and left (heavy)'),
          sym('┳', 'Horizontal and down (heavy)'),
          sym('┻', 'Horizontal and up (heavy)'),
          sym('╋', 'Horizontal and vertical (heavy)'),
          sym('╸', 'Left stub (heavy)'),
          sym('╹', 'Up stub (heavy)'),
          sym('╺', 'Right stub (heavy)'),
          sym('╻', 'Down stub (heavy)'),
        ],
      },
    ],
  },
  {
    name: 'Box Drawing (Dashed)',
    groups: [
      {
        name: 'Triple dash',
        symbols: [
          sym('┄', 'Horizontal triple dash (light)'),
          sym('┅', 'Horizontal triple dash (heavy)'),
          sym('┆', 'Vertical triple dash (light)'),
          sym('┇', 'Vertical triple dash (heavy)'),
        ],
      },
      {
        name: 'Quadruple dash',
        symbols: [
          sym('┈', 'Horizontal quadruple dash (light)'),
          sym('┉', 'Horizontal quadruple dash (heavy)'),
          sym('┊', 'Vertical quadruple dash (light)'),
          sym('┋', 'Vertical quadruple dash (heavy)'),
        ],
      },
      {
        name: 'Double dash',
        symbols: [
          sym('╌', 'Horizontal double dash (light)'),
          sym('╍', 'Horizontal double dash (heavy)'),
          sym('╎', 'Vertical double dash (light)'),
          sym('╏', 'Vertical double dash (heavy)'),
        ],
      },
    ],
  },
  {
    name: 'Box Drawing (Arcs & Diagonals)',
    groups: [
      {
        name: 'Arcs',
        symbols: [
          sym('╭', 'Arc, upper-left corner'),
          sym('╮', 'Arc, upper-right corner'),
          sym('╯', 'Arc, lower-right corner'),
          sym('╰', 'Arc, lower-left corner'),
        ],
      },
      {
        name: 'Diagonals',
        symbols: [
          sym('╱', 'Diagonal, rising'),
          sym('╲', 'Diagonal, falling'),
          sym('╳', 'Diagonal cross'),
        ],
      },
    ],
  },
  {
    name: 'Box Drawing (Double)',
    groups: [
      {
        name: null,
        symbols: [
          sym('═', 'Double horizontal line'),
          sym('║', 'Double vertical line'),
          sym('╔', 'Double upper-left corner'),
          sym('╗', 'Double upper-right corner'),
          sym('╚', 'Double lower-left corner'),
          sym('╝', 'Double lower-right corner'),
          sym('╠', 'Double vertical and right'),
          sym('╣', 'Double vertical and left'),
          sym('╦', 'Double horizontal and down'),
          sym('╩', 'Double horizontal and up'),
          sym('╬', 'Double horizontal and vertical'),
        ],
      },
    ],
  },
  {
    name: 'Shading',
    groups: [
      {
        name: null,
        symbols: [
          sym('░', 'Light shade'),
          sym('▒', 'Medium shade'),
          sym('▓', 'Dark shade'),
          sym('█', 'Full block'),
          sym('▄', 'Lower half block'),
          sym('▀', 'Upper half block'),
          sym('■', 'Black square'),
        ],
      },
    ],
  },
  {
    name: 'Nature',
    groups: [
      {
        name: 'Water',
        symbols: [
          sym('~', 'Water, calm'),
          sym('≈', 'Water, waves'),
          sym('≋', 'Water, rough'),
          sym('∿', 'Current/flow'),
          sym('═', 'Bridge (double)'),
          sym('║', 'Bridge (double, vertical)'),
          sym('\\', 'Shoreline'),
          sym('/', 'Shoreline'),
          sym('░', 'Shallows'),
        ],
      },
      {
        name: 'Land',
        symbols: [
          sym('.', 'Ground'),
          sym(',', 'Scrub'),
          sym(';', 'Grass'),
          sym(':', 'Rocky ground'),
          sym('·', 'Dirt'),
          sym('"', 'Tall grass'),
          sym('_', 'Flat ground'),
          sym('-', 'Path'),
          sym('∴', 'Scattered rocks'),
          sym('≡', 'Terraced ground'),
        ],
      },
      {
        name: 'Elevation',
        symbols: [
          sym('^', 'Peak/hill'),
          sym('n', 'Hill'),
          sym('m', 'Mountain'),
          sym('A', 'Mountain peak'),
          sym('▲', 'Cliff (up)'),
          sym('▼', 'Cliff (down)'),
          sym('#', 'Rocky wall'),
          sym('O', 'Boulder'),
          sym('o', 'Rock'),
          sym('█', 'Cliff face'),
        ],
      },
      {
        name: 'Vegetation',
        symbols: [
          sym('T', 'Tree'),
          sym('t', 'Sapling'),
          sym('Y', 'Dead tree'),
          sym('↑', 'Tall tree'),
          sym('♣', 'Bush/canopy'),
          sym('♠', 'Conifer'),
          sym('♧', 'Shrub'),
          sym('*', 'Flowers'),
          sym('+', 'Undergrowth'),
          sym('%', 'Thicket'),
          sym("'", 'Grass tuft'),
          sym('`', 'Weeds'),
        ],
      },
      {
        name: 'Features',
        symbols: [
          sym('@', 'Landmark'),
          sym('⌂', 'Structure'),
          sym('†', 'Grave/shrine'),
          sym('x', 'Ruin'),
          sym('?', 'Unknown/mystery'),
          sym('!', 'Point of interest'),
          sym('$', 'Treasure'),
          sym('&', 'Camp'),
          sym('¤', 'Special resource'),
        ],
      },
      {
        name: 'Empty',
        symbols: [sym('·', 'Empty/unmarked')],
      },
    ],
  },
  {
    name: 'Dungeon',
    groups: [
      {
        name: 'Walls',
        symbols: [
          sym('█', 'Solid wall'),
          sym('■', 'Wall block'),
          sym('□', 'Hollow wall block'),
          sym('░', 'Crumbling wall'),
          sym('▒', 'Damaged wall'),
          sym('▓', 'Rubble'),
          sym('|', 'Vertical wall'),
          sym('-', 'Horizontal wall'),
          sym('+', 'Wall junction'),
          sym('#', 'Rough wall'),
          sym('O', 'Pillar'),
          sym('o', 'Column'),
        ],
      },
      {
        name: 'Floors',
        symbols: [
          sym('.', 'Floor'),
          sym('·', 'Worn floor'),
          sym(',', 'Debris'),
          sym(':', 'Cracked floor'),
          sym('_', 'Flat floor'),
        ],
      },
      {
        name: 'Features',
        symbols: [
          sym('/', 'Passage'),
          sym('\\', 'Passage'),
          sym('x', 'Trap'),
          sym('!', 'Danger'),
          sym('$', 'Treasure'),
          sym('?', 'Unknown'),
          sym('@', 'Landmark'),
          sym('^', 'Stairs up'),
          sym('v', 'Stairs down'),
          sym('▲', 'Ramp up'),
          sym('▼', 'Ramp down'),
          sym('◆', 'Gem/key'),
          sym('◇', 'Empty socket'),
          sym('~', 'Water/hazard'),
        ],
      },
    ],
  },
  {
    name: 'Buildings',
    groups: [
      {
        name: 'Buildings',
        symbols: [
          sym('█', 'Solid wall'),
          sym('░', 'Facade'),
          sym('▓', 'Damaged wall'),
          sym('|', 'Vertical wall'),
          sym('-', 'Horizontal wall'),
          sym('+', 'Wall junction'),
          sym('/', 'Diagonal wall'),
          sym('\\', 'Diagonal wall'),
          sym('#', 'Rough wall'),
          sym('H', 'House'),
          sym('M', 'Manor/monument'),
          sym('W', 'Warehouse'),
          sym('⌂', 'Structure'),
        ],
      },
      {
        name: 'Floors',
        symbols: [
          sym('.', 'Floor'),
          sym(',', 'Debris'),
          sym(':', 'Cracked floor'),
          sym('·', 'Worn floor'),
          sym('_', 'Flat floor'),
          sym('=', 'Interior floor'),
        ],
      },
      {
        name: 'Roads',
        symbols: [
          sym('═', 'Road (double)'),
          sym('║', 'Road (double, vertical)'),
          sym('╬', 'Crossroads'),
          sym('╔', 'Road corner'),
          sym('╗', 'Road corner'),
          sym('╚', 'Road corner'),
          sym('╝', 'Road corner'),
          sym('≈', 'Bridge/canal'),
        ],
      },
      {
        name: 'Features',
        symbols: [
          sym('o', 'Post/marker'),
          sym('O', 'Well/plaza'),
          sym('@', 'Landmark'),
          sym('$', 'Market'),
          sym('&', 'Gathering place'),
          sym('T', 'Tree'),
          sym('t', 'Sapling'),
          sym('*', 'Notable feature'),
          sym('¤', 'Special resource'),
          sym('x', 'Ruin'),
          sym('!', 'Point of interest'),
          sym('?', 'Unknown'),
          sym('†', 'Shrine/grave'),
          sym('‡', 'Monument'),
          sym('⌘', 'Waypoint'),
        ],
      },
    ],
  },
];
