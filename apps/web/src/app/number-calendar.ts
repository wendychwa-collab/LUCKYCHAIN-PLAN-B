export type ElementName = "木" | "火" | "土" | "金" | "水";
export type Animal = "鼠" | "牛" | "虎" | "兔" | "龙" | "蛇" | "马" | "羊" | "猴" | "鸡" | "狗" | "猪";
export type NumberInfo = { number: number; stemBranch: string; animal: Animal; element: ElementName; color: string };

export const stems = ["甲","乙","丙","丁","戊","己","庚","辛","壬","癸"] as const;
export const branches = ["子","丑","寅","卯","辰","巳","午","未","申","酉","戌","亥"] as const;
export const animals: Animal[] = ["鼠","牛","虎","兔","龙","蛇","马","羊","猴","鸡","狗","猪"];
export const elementByStem: ElementName[] = ["木","木","火","火","土","土","金","金","水","水"];
export const elementColors: Record<ElementName,string> = { 木:"#69b887",火:"#e47761",土:"#d2a65e",金:"#e0cc8a",水:"#78a9dc" };
export const animalGlyph: Record<Animal,string> = { 鼠:"🐀",牛:"🐂",虎:"🐅",兔:"🐇",龙:"🐉",蛇:"🐍",马:"🐎",羊:"🐑",猴:"🐒",鸡:"🐓",狗:"🐕",猪:"🐖" };

const OFFICIAL_LI_CHUN_UTC: Record<number,number> = {
  // Hong Kong Observatory almanacs, converted from HKT (UTC+8) to UTC.
  2025: Date.UTC(2025,1,3,14,10),
  2026: Date.UTC(2026,1,3,20,2),
  2027: Date.UTC(2027,1,4,1,46),
};

function normalizeAngle(value:number) { return ((value % 360) + 360) % 360; }

// Apparent geocentric solar longitude; Li Chun is the 315-degree crossing.
function apparentSolarLongitude(timestamp:number) {
  const julianDay = timestamp / 86400000 + 2440587.5;
  const t = (julianDay - 2451545) / 36525;
  const l0 = normalizeAngle(280.46646 + 36000.76983*t + 0.0003032*t*t);
  const m = normalizeAngle(357.52911 + 35999.05029*t - 0.0001537*t*t);
  const radians = Math.PI / 180;
  const correction =
    (1.914602 - 0.004817*t - 0.000014*t*t)*Math.sin(m*radians) +
    (0.019993 - 0.000101*t)*Math.sin(2*m*radians) +
    0.000289*Math.sin(3*m*radians);
  const omega = normalizeAngle(125.04 - 1934.136*t);
  return normalizeAngle(l0 + correction - 0.00569 - 0.00478*Math.sin(omega*radians));
}

function calculateLiChunUtc(year:number) {
  let low = Date.UTC(year,1,1,0,0);
  let high = Date.UTC(year,1,8,0,0);
  for(let i=0;i<56;i++){
    const middle = (low+high)/2;
    if(apparentSolarLongitude(middle)<315) low=middle;
    else high=middle;
  }
  return Math.round((low+high)/2);
}

export function getLiChunUtc(year:number) {
  return OFFICIAL_LI_CHUN_UTC[year] ?? calculateLiChunUtc(year);
}

export function getGanzhiYearIndex(date:Date) {
  const civilYear = date.getUTCFullYear();
  const effectiveYear = date.getTime() < getLiChunUtc(civilYear) ? civilYear-1 : civilYear;
  return ((effectiveYear-1984)%60+60)%60;
}

export function getNextLiChunUtc(date:Date) {
  const civilYear = date.getUTCFullYear();
  const currentLiChun = getLiChunUtc(civilYear);
  return date.getTime() < currentLiChun ? currentLiChun : getLiChunUtc(civilYear+1);
}

export function getNumberInfoForYear(number:number,yearIndex:number):NumberInfo {
  const index = (yearIndex + number - 1) % 60;
  const stemIndex = index % 10;
  const branchIndex = index % 12;
  const element = elementByStem[stemIndex];
  return { number, stemBranch: stems[stemIndex]+branches[branchIndex], animal: animals[branchIndex], element, color: elementColors[element] };
}

export function getNumberInfo(number:number,date:Date):NumberInfo {
  return getNumberInfoForYear(number,getGanzhiYearIndex(date));
}
