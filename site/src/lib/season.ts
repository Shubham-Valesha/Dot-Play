/** Time zones south of the equator, where December is summer. Matched by prefix. */
const SOUTHERN_ZONES = [
  "Australia/",
  "Antarctica/",
  "Pacific/Auckland",
  "Pacific/Chatham",
  "Pacific/Fiji",
  "Pacific/Tongatapu",
  "Pacific/Apia",
  "America/Argentina/",
  "America/Buenos_Aires",
  "America/Sao_Paulo",
  "America/Santiago",
  "America/Montevideo",
  "America/Asuncion",
  "America/La_Paz",
  "America/Lima",
  "Africa/Johannesburg",
  "Africa/Maputo",
  "Africa/Harare",
  "Africa/Windhoek",
  "Africa/Gaborone",
  "Africa/Lusaka",
  "Indian/Mauritius",
  "Indian/Reunion",
];

export function isSouthernZone(timeZone: string): boolean {
  return SOUTHERN_ZONES.some((zone) => timeZone.startsWith(zone));
}

/**
 * Whether it's winter where the visitor is: December to February in the north, June to
 * August in the south. The place comes from the computer's time zone, so nothing is asked
 * and nothing is sent anywhere.
 */
export function isSnowSeason(date: Date, timeZone: string): boolean {
  const month = date.getMonth(); // 0 = January
  return isSouthernZone(timeZone) ? month >= 5 && month <= 7 : month === 11 || month <= 1;
}
