// Eligibility precedes scoring. An address, a map pin and an approved source
// can all be accurate without identifying a business at that location.
type Tags = Record<string, unknown>;
type Place = { name: string; address?: string | null; subcategory?: string | null };

export const exclusionLabels = {
  address_only: 'Road or address only',
  residential: 'Private residence or residential compound',
  non_business_feature: 'Public infrastructure or non-commercial place',
  insufficient_identity: 'No clear business name or trading activity',
};

export type Exclusion = keyof typeof exclusionLabels;

const words = (value: unknown) => typeof value === 'string'
  ? value.normalize('NFKC').toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() : '';
const streetEnd = /\b(?:road|rd|street|str|st|avenue|ave|crescent|cres|close|cl|drive|dr|lane|ln|boulevard|blvd|way|express\s?way|highway|hwy|bypass|junction|roundabout|bus\s?stop|flyover|bridge|layout|cul de sac|axis|access route|ring road|service lane)(?: \d+[a-z]?)?$/;
const numbered = /^(?:(?:no|number|plot|block|house|flat|unit|km|kilometre|suite|shop) *)?\d+[a-z]?\b/;
const activity = /\b(?:banks?|plc|ltd|limited|agency|enterprises?|ventures?|services?|hospitals?|clinics?|health|phc|medical|maternity|nursing home|care home|pharmac(?:y|ies)|chemist|schools?|academy|college|university|library|hotels?|guest\s?house|lodge|suites?|resort|restaurant|bar|cafe|kitchen|boutique|stores?|supermarket|mall|bakery|bakes|laundry|cleaners|salon|barbers?|plumbing|tailors?|fashion|studio|logistics|motors|filling station|fuel station|business cent(?:er|re)|office|telecom|shop|mart|foods?|grill|spa|cinema|microfinance)\b/;
const accommodation = /\b(?:serviced|short\s?(?:lets?|stays?|rentals?)|holiday|vacation|rentals?|airbnb|guest\s?house|lodge|suites?|hotels?|resort|hostels?|stays|bed and breakfast)\b/;
const civic = /^(?:amenity:(?:townhall|courthouse|police|fire_station|place_of_worship|grave_yard|parking|bus_stop)|office:(?:government|diplomatic|political_party|religion|military)|building:(?:church|mosque|government))$/;
const tag = (tags: Tags, key: string) => typeof tags[key] === 'string' ? tags[key].trim().toLowerCase() : '';

export function savedTags(json?: string | null) {
  if (!json) return undefined;
  try { return JSON.parse(json)?.tags; } catch { return undefined; }
}

export function nonBusinessReason(place: Place, raw?: unknown): Exclusion | null {
  const tags: Tags = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Tags : {};
  const name = words(place.name);
  const category = place.subcategory?.toLowerCase() ?? '';
  const building = tag(tags, 'building');
  const road = tag(tags, 'highway');
  if ((road && !['no','services','rest_area'].includes(road)) || tag(tags,'route') === 'road' ||
      tag(tags,'type') === 'associatedstreet' || tag(tags,'junction') === 'roundabout') return 'address_only';
  if (['private','no','residents'].includes(tag(tags,'access')) || tag(tags,'residential') === 'private' ||
      ['office','shop','tourism'].some(k => /^(residential|house|home)$/.test(tag(tags,k)))) return 'residential';
  if (civic.test(category) || ['amenity','office','building'].some(k => civic.test(k + ':' + tag(tags,k))) ||
      ['boundary','route'].includes(tag(tags,'type')) || tag(tags,'boundary') === 'administrative' ||
      ['demolished','abandoned','disused','vacant','ruins','construction'].includes(building) ||
      ['abandoned','disused','demolished'].some(k => tag(tags,k) === 'yes') ||
      ['shop','office','craft','healthcare','industrial'].some(k => /^(vacant|closed|empty|disused|abandoned)$/.test(tag(tags,k)))) return 'non_business_feature';

  const business = activity.test(name);
  const lodging = accommodation.test(name);
  const hotel = /^(hotel|guest_house|motel|hostel|resort)$/.test(tag(tags,'tourism')) ||
    /^tourism:(hotel|guest_house|motel|hostel|resort)$/.test(category);
  const foodVenue = /^(restaurant|cafe|bar|fast_food|pub)$/.test(tag(tags,'amenity')) ||
    /^amenity:(restaurant|cafe|bar|fast_food|pub)$/.test(category);
  const housing = /^(house|residential|apartments|detached|semidetached_house|bungalow|terrace|dormitory|hut|static_caravan)$/.test(building) ||
    tag(tags,'landuse') === 'residential' || tag(tags,'building:use') === 'residential';
  const specificTrade = ['shop','craft','healthcare','office','amenity'].some(k => {
    const value = tag(tags,k) || (category.startsWith(k + ':') ? category.slice(k.length + 1) : '');
    return value && !/^(yes|no|other|unknown|vacant|company|variety_store|general|private|residential)$/.test(value);
  });
  if (tag(tags,'office') === 'private' && !business && !/\b(?:agency|hub|consulting|company)\b/.test(name)) return 'insufficient_identity';
  if (housing && !specificTrade && !business && !lodging) return 'residential';
  if ((tag(tags,'place') || tag(tags,'natural')) && !specificTrade && !business && !lodging) return 'non_business_feature';
  // Tag-only classification is also used without a name. Normalization and
  // persistence separately require the name to be present.
  if (!place.name) return null;
  if (!name) return 'insufficient_identity';

  const first = words(place.name.split(/[,;]/,1)[0]);
  const street = words(tags['addr:street']);
  const full = words(tags['addr:full'] || place.address);
  const house = words(tags['addr:housenumber']);
  // Preserve a trading name followed by a branch address. Restaurants and
  // hotels also use location-like names such as “Silk Road” or “House 42”.
  // Some businesses include a number in their trading name, then append
  // their own address. A street named after a school is still an address.
  const provider = /^(?:amenity|healthcare|building):(hospital|clinic|doctors|pharmacy|school)$/;
  const numberedProvider = (provider.test(category) || ['amenity','healthcare','building'].some(k => provider.test(k + ':' + tag(tags,k)))) &&
    /\b(?:hospital|clinic|medical|pharmacy|health centre|school) [a-z0-9]+ /.test(first);
  const numberedAddress = /^(?:no |number |plot |flat |block |house |unit |shop )?\d+[a-z]?(?: \d+[a-z]?)?$/.test(name);
  if (name === street || (house && name === house + ' ' + street) ||
      (name === full && (numbered.test(name) || streetEnd.test(first) || !business))) return 'address_only';
  if ((numberedAddress && !((foodVenue || hotel) && name.startsWith('house '))) ||
      (streetEnd.test(first) && !numberedProvider && (numbered.test(first) || (!business && !lodging && !foodVenue))) ||
      (numbered.test(name) && !business && !lodging && /\b(?:street|road|rd|avenue|close|lane|junction|expressway|highway|crescent|off)\b/.test(name))) {
    return 'address_only';
  }
  if (/^(?:home|house|private residence|residential building)$/.test(name) || /\b(?:private (?:residence|home|house|property|compound)|residence of|family (?:house|compound)|staff quarters|residential (?:building|house|area|estate)|my (?:house|home))\b/.test(name) ||
      (!business && !lodging && /['’]s\s+(house|home|residence|compound)\s*$/i.test(place.name)) ||
      (!business && !lodging && !hotel && /\b(?:residence|residences|compound|quarters|estate|family home|bungalow|residential)$/.test(name)) ||
      (!business && !lodging && /\b(?:house|home|villa)$/.test(name) && !specificTrade && !hotel)) {
    return 'residential';
  }
  if (!business && !lodging && /\b(?:mosque|church|cemetery|police station|security post|check\s?point|fire service|town hall|traditional palace|bus stop)$/.test(name)) return 'non_business_feature';
  if (/^(?:unknown|unnamed|none|n a|nil|null|test|shops?|stores?|business|office|building|apartments?|block of shops|commercial building|market|hotel|restaurant|pharmacy|school|hospital|bar|bank|road|street)$/.test(name)) return 'insufficient_identity';

  // The Nigeria extract contains many ordinary houses, estates and address
  // points tagged tourism=apartment. Require a named accommodation offering.
  if ((category === 'tourism:apartment' || tag(tags,'tourism') === 'apartment') &&
      !lodging && !specificTrade && !/\bapartments?\b/.test(name)) return 'insufficient_identity';
  return null;
}
