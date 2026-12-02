/**
 * A stylised dotted world map (pure SVG, no tiles, no network). Decorative: it carries NO data and draws NO pins, because the devices
 * overview API returns no coordinates. The real figures sit beside it and the Mapping page holds the live map.
 * Outlines are deliberately coarse equirectangular polygons ([longitude, latitude]); the dot pattern hides the roughness.
 */
type Ring = ReadonlyArray<readonly [number, number]>;

const LAND: ReadonlyArray<Ring> = [
  // North America
  [[-168, 66], [-162, 70], [-141, 70], [-128, 70], [-115, 68], [-95, 72], [-85, 70], [-80, 63], [-94, 60], [-93, 52], [-83, 55], [-79, 52], [-76, 60], [-65, 60], [-60, 55], [-56, 52], [-66, 45], [-70, 42], [-76, 36], [-81, 31], [-80, 25], [-83, 29], [-90, 30], [-97, 27], [-97, 22], [-90, 21], [-87, 21], [-88, 16], [-83, 10], [-79, 9], [-83, 8], [-86, 12], [-92, 15], [-105, 20], [-110, 24], [-112, 29], [-117, 32], [-121, 35], [-124, 40], [-124, 47], [-130, 55], [-140, 60], [-150, 60], [-158, 57], [-165, 60]],
  // Greenland
  [[-73, 78], [-60, 82], [-30, 83], [-20, 80], [-20, 70], [-40, 62], [-50, 64], [-55, 70]],
  // South America
  [[-80, 9], [-72, 12], [-62, 10], [-52, 5], [-50, 0], [-40, -3], [-35, -8], [-39, -15], [-41, -22], [-48, -26], [-53, -34], [-58, -38], [-65, -42], [-68, -52], [-72, -54], [-75, -48], [-73, -37], [-71, -30], [-70, -18], [-76, -14], [-81, -5], [-80, 0]],
  // Europe and Scandinavia
  [[-10, 36], [-9, 43], [-2, 44], [-4, 48], [2, 51], [8, 54], [10, 57], [5, 60], [5, 62], [14, 68], [24, 71], [30, 70], [28, 60], [24, 56], [20, 54], [14, 54], [12, 45], [16, 41], [18, 40], [15, 38], [10, 44], [3, 43], [-6, 36]],
  // British Isles
  [[-5, 50], [2, 51], [-2, 57], [-6, 58], [-8, 54]],
  // Africa
  [[-17, 21], [-10, 30], [-6, 36], [10, 37], [20, 33], [32, 31], [35, 28], [43, 12], [51, 12], [45, 3], [40, -5], [40, -15], [35, -24], [27, -34], [18, -34], [12, -18], [13, -8], [9, -2], [9, 4], [-5, 5], [-13, 8], [-17, 14]],
  // Asia
  [[30, 70], [60, 70], [75, 73], [100, 78], [115, 73], [140, 72], [160, 70], [180, 68], [170, 60], [160, 55], [142, 52], [140, 45], [132, 43], [128, 38], [126, 34], [121, 30], [122, 25], [110, 20], [108, 12], [104, 9], [100, 13], [98, 8], [100, 2], [104, 1], [98, 17], [92, 22], [86, 20], [80, 15], [78, 8], [73, 17], [72, 22], [66, 25], [57, 25], [56, 27], [48, 30], [44, 37], [36, 37], [28, 41], [30, 45], [40, 47], [50, 47], [60, 55], [50, 60]],
  // Arabian Peninsula
  [[35, 28], [43, 13], [52, 16], [58, 22], [56, 26], [48, 30], [39, 30]],
  // Japan
  [[130, 32], [135, 34], [141, 38], [142, 44], [140, 40], [135, 36]],
  // Borneo and Sumatra
  [[109, 1], [118, 7], [119, -3], [111, -3]],
  [[95, 5], [104, -3], [106, -6], [98, 0]],
  // Australia
  [[114, -22], [122, -18], [130, -12], [136, -12], [142, -11], [146, -19], [153, -26], [150, -37], [141, -38], [135, -34], [129, -32], [115, -34]],
  // New Zealand
  [[172, -34], [178, -38], [174, -42], [168, -46], [171, -41]],
];

const toPath = (ring: Ring): string => `${ring.map(([lon, lat], index) => `${index === 0 ? 'M' : 'L'}${(lon + 180).toFixed(1)} ${(90 - lat).toFixed(1)}`).join(' ')}Z`;
const LAND_PATH = LAND.map(toPath).join(' ');

export default function WorldMap({label}: {label: string}): React.JSX.Element {
  return (
    <svg viewBox="0 16 360 132" role="img" aria-label={label} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
      <defs>
        <pattern id="admin-map-dots" width="3.4" height="3.4" patternUnits="userSpaceOnUse">
          <circle cx="1.7" cy="1.7" r="1" fill="#4f8ff7" opacity=".7" />
        </pattern>
        <radialGradient id="admin-map-glow" cx="50%" cy="50%" r="60%">
          <stop offset="0" stopColor="#1d4ed8" stopOpacity=".22" />
          <stop offset="1" stopColor="#1d4ed8" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect x="0" y="16" width="360" height="132" fill="url(#admin-map-glow)" />
      <path d={LAND_PATH} fill="url(#admin-map-dots)" />
    </svg>
  );
}
