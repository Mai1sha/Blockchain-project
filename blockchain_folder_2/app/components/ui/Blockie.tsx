function seeded(address: string) {
  const seed = [0, 0, 0, 0];
  const text = address.toLowerCase();
  for (let i = 0; i < text.length; i++) {
    seed[i % 4] = ((seed[i % 4] << 5) - seed[i % 4] + text.charCodeAt(i)) | 0;
  }
  return () => {
    const t = seed[0] ^ (seed[0] << 11);
    seed[0] = seed[1];
    seed[1] = seed[2];
    seed[2] = seed[3];
    seed[3] = seed[3] ^ (seed[3] >> 19) ^ t ^ (t >> 8);
    return (seed[3] >>> 0) / ((1 << 31) >>> 0);
  };
}

function colour(rand: () => number) {
  const h = Math.floor(rand() * 360);
  const s = rand() * 60 + 40;
  const l = (rand() + rand() + rand() + rand()) * 25;
  return `hsl(${h} ${s.toFixed(0)}% ${l.toFixed(0)}%)`;
}

export default function Blockie({ address, size = 20, className = "" }: { address: string; size?: number; className?: string }) {
  const rand = seeded(address);
  const fg = colour(rand);
  const bg = colour(rand);
  const spot = colour(rand);
  const cells: { x: number; y: number; c: string }[] = [];
  for (let y = 0; y < 8; y++) {
    const half = Array.from({ length: 4 }, () => Math.floor(rand() * 2.3));
    const row = [...half, ...half.slice().reverse()];
    row.forEach((v, x) => {
      if (v === 1) cells.push({ x, y, c: fg });
      if (v === 2) cells.push({ x, y, c: spot });
    });
  }
  return (
    <svg
      viewBox="0 0 8 8"
      width={size}
      height={size}
      aria-hidden="true"
      shapeRendering="crispEdges"
      className={`shrink-0 rounded-full ${className}`}
    >
      <rect width="8" height="8" fill={bg} />
      {cells.map((cell) => (
        <rect key={`${cell.x}-${cell.y}`} x={cell.x} y={cell.y} width="1" height="1" fill={cell.c} />
      ))}
    </svg>
  );
}
