const MESES_ES_CORTO = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];

function normStr(s?: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isLecheLaEstrella(itemNombre?: string, proveedor?: string): boolean {
  const item = normStr(itemNombre);
  const prov = normStr(proveedor);
  const isMilk = item.includes('leche') || (!item && prov.includes('estrella'));
  const isEstrella = item.includes('estrella') || prov.includes('estrella');
  return isMilk && isEstrella;
}

export function buildLecheLaEstrellaLot(fechaStr?: string, existingLots: string[] = []): string {
  const cleanDate = String(fechaStr || '').trim().slice(0, 10);
  let year: number;
  let monthIdx: number;
  let day: number;
  const m = cleanDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    year = parseInt(m[1], 10);
    monthIdx = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
    day = parseInt(m[3], 10);
  } else {
    const now = new Date();
    year = now.getFullYear();
    monthIdx = now.getMonth();
    day = now.getDate();
  }
  const dd = String(day).padStart(2, '0');
  const mmm = MESES_ES_CORTO[monthIdx] || 'MES';
  const base = `LEC-EST-${dd}${mmm}${year}`;
  const used = new Set(existingLots.map((l) => String(l || '').trim().toUpperCase()).filter(Boolean));
  if (!used.has(base)) return base;
  let seq = 2;
  while (used.has(`${base}-${seq}`)) seq++;
  return `${base}-${seq}`;
}
