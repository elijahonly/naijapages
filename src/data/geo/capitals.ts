/**
 * Each state capital (WGS84 latitude, longitude), keyed like `StateInfo.key`. The capital names themselves live in
 * `STATES_DATA`. Used to place the city lights on the homepage map; `nigeriaGeo.test.ts` checks that every one falls
 * inside its own state's polygon.
 */
export const STATE_CAPITALS: Readonly<Record<string, readonly [lat: number, lon: number]>> = {
  abia: [5.525, 7.49], // Umuahia
  adamawa: [9.2035, 12.4954], // Yola
  'akwa-ibom': [5.0377, 7.9128], // Uyo
  anambra: [6.2107, 7.07], // Awka
  bauchi: [10.3158, 9.8442], // Bauchi
  bayelsa: [4.9267, 6.2676], // Yenagoa
  benue: [7.7337, 8.5214], // Makurdi
  borno: [11.8311, 13.151], // Maiduguri
  'cross-river': [4.9757, 8.3417], // Calabar
  delta: [6.198, 6.7336], // Asaba
  ebonyi: [6.3249, 8.1137], // Abakaliki
  edo: [6.335, 5.6037], // Benin City
  ekiti: [7.6211, 5.2214], // Ado-Ekiti
  enugu: [6.4584, 7.5464], // Enugu
  fct: [9.0765, 7.3986], // Abuja
  gombe: [10.2897, 11.1673], // Gombe
  imo: [5.4836, 7.0333], // Owerri
  jigawa: [11.7561, 9.3388], // Dutse
  kaduna: [10.5105, 7.4165], // Kaduna
  kano: [12.0022, 8.592], // Kano
  katsina: [12.9908, 7.6018], // Katsina
  kebbi: [12.4539, 4.1975], // Birnin Kebbi
  kogi: [7.8023, 6.7333], // Lokoja
  kwara: [8.4966, 4.5421], // Ilorin
  lagos: [6.6018, 3.3515], // Ikeja
  nasarawa: [8.4939, 8.5156], // Lafia
  niger: [9.6139, 6.5569], // Minna
  ogun: [7.1475, 3.3619], // Abeokuta
  ondo: [7.2571, 5.2058], // Akure
  osun: [7.7827, 4.5418], // Osogbo
  oyo: [7.3775, 3.947], // Ibadan
  plateau: [9.8965, 8.8583], // Jos
  rivers: [4.8156, 7.0498], // Port Harcourt
  sokoto: [13.0059, 5.2476], // Sokoto
  taraba: [8.8833, 11.3667], // Jalingo
  yobe: [11.747, 11.9608], // Damaturu
  zamfara: [12.1704, 6.6641], // Gusau
};
