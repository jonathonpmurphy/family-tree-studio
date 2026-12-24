/**
 * geo-atlas.js — Lightweight Zero-Dependency World & U.S. Geographic Engine +
 * Automated Trip Generators (EXIF Photos, .ICS Calendars, Itinerary Prompts & Event Convergence).
 *
 * Uses a single equirectangular projection shared by both the stylized continent silhouettes
 * and all geocoded city/event pins, so pins & arcs always align accurately whether zoomed
 * into the U.S., North Atlantic (Europe <-> USA migrations), or the entire globe.
 */

import { inferTransportMode } from './analytics.js';
import { displayName } from './gedcom-parser.js';
import { WORLD_COUNTRY_RINGS, US_STATE_RINGS } from './world-coastlines.js';

/* ---------- Built-In Offline Coordinate Dictionaries ---------- */

const US_STATE_COORDS = {
  alabama: [32.8, -86.8, 'Alabama, USA'], al: [32.8, -86.8, 'Alabama, USA'],
  alaska: [64.2, -149.5, 'Alaska, USA'], ak: [64.2, -149.5, 'Alaska, USA'],
  arizona: [34.0, -111.5, 'Arizona, USA'], az: [34.0, -111.5, 'Arizona, USA'],
  arkansas: [34.8, -92.4, 'Arkansas, USA'], ar: [34.8, -92.4, 'Arkansas, USA'],
  california: [36.8, -119.4, 'California, USA'], ca: [36.8, -119.4, 'California, USA'],
  colorado: [39.0, -105.5, 'Colorado, USA'], co: [39.0, -105.5, 'Colorado, USA'],
  connecticut: [41.6, -72.7, 'Connecticut, USA'], ct: [41.6, -72.7, 'Connecticut, USA'],
  delaware: [39.0, -75.5, 'Delaware, USA'], de: [39.0, -75.5, 'Delaware, USA'],
  florida: [27.9, -81.7, 'Florida, USA'], fl: [27.9, -81.7, 'Florida, USA'],
  georgia: [32.7, -83.4, 'Georgia, USA'], ga: [32.7, -83.4, 'Georgia, USA'],
  hawaii: [20.8, -156.3, 'Hawaii, USA'], hi: [20.8, -156.3, 'Hawaii, USA'],
  idaho: [44.2, -114.5, 'Idaho, USA'], id: [44.2, -114.5, 'Idaho, USA'],
  illinois: [40.0, -89.2, 'Illinois, USA'], il: [40.0, -89.2, 'Illinois, USA'],
  indiana: [39.9, -86.3, 'Indiana, USA'], in: [39.9, -86.3, 'Indiana, USA'],
  iowa: [42.0, -93.5, 'Iowa, USA'], ia: [42.0, -93.5, 'Iowa, USA'],
  kansas: [38.5, -98.4, 'Kansas, USA'], ks: [38.5, -98.4, 'Kansas, USA'],
  kentucky: [37.8, -84.3, 'Kentucky, USA'], ky: [37.8, -84.3, 'Kentucky, USA'],
  louisiana: [30.9, -91.9, 'Louisiana, USA'], la: [30.9, -91.9, 'Louisiana, USA'],
  maine: [45.3, -69.2, 'Maine, USA'], me: [45.3, -69.2, 'Maine, USA'],
  maryland: [39.0, -76.6, 'Maryland, USA'], md: [39.0, -76.6, 'Maryland, USA'],
  massachusetts: [42.3, -71.8, 'Massachusetts, USA'], ma: [42.3, -71.8, 'Massachusetts, USA'],
  michigan: [44.3, -85.6, 'Michigan, USA'], mi: [44.3, -85.6, 'Michigan, USA'],
  minnesota: [46.4, -94.3, 'Minnesota, USA'], mn: [46.4, -94.3, 'Minnesota, USA'],
  mississippi: [32.7, -89.7, 'Mississippi, USA'], ms: [32.7, -89.7, 'Mississippi, USA'],
  missouri: [38.4, -92.5, 'Missouri, USA'], mo: [38.4, -92.5, 'Missouri, USA'],
  montana: [46.9, -110.4, 'Montana, USA'], mt: [46.9, -110.4, 'Montana, USA'],
  nebraska: [41.5, -99.8, 'Nebraska, USA'], ne: [41.5, -99.8, 'Nebraska, USA'],
  nevada: [39.3, -116.6, 'Nevada, USA'], nv: [39.3, -116.6, 'Nevada, USA'],
  'new hampshire': [43.7, -71.6, 'New Hampshire, USA'], nh: [43.7, -71.6, 'New Hampshire, USA'],
  'new jersey': [40.2, -74.5, 'New Jersey, USA'], nj: [40.2, -74.5, 'New Jersey, USA'],
  'new mexico': [34.4, -106.1, 'New Mexico, USA'], nm: [34.4, -106.1, 'New Mexico, USA'],
  'new york': [42.9, -75.5, 'New York, USA'], ny: [42.9, -75.5, 'New York, USA'],
  'north carolina': [35.6, -79.4, 'North Carolina, USA'], nc: [35.6, -79.4, 'North Carolina, USA'],
  'north dakota': [47.5, -100.5, 'North Dakota, USA'], nd: [47.5, -100.5, 'North Dakota, USA'],
  ohio: [40.4, -82.8, 'Ohio, USA'], oh: [40.4, -82.8, 'Ohio, USA'],
  oklahoma: [35.6, -97.5, 'Oklahoma, USA'], ok: [35.6, -97.5, 'Oklahoma, USA'],
  oregon: [43.9, -120.6, 'Oregon, USA'], or: [43.9, -120.6, 'Oregon, USA'],
  pennsylvania: [40.9, -77.8, 'Pennsylvania, USA'], pa: [40.9, -77.8, 'Pennsylvania, USA'],
  'rhode island': [41.7, -71.5, 'Rhode Island, USA'], ri: [41.7, -71.5, 'Rhode Island, USA'],
  'south carolina': [33.9, -80.9, 'South Carolina, USA'], sc: [33.9, -80.9, 'South Carolina, USA'],
  'south dakota': [44.4, -100.2, 'South Dakota, USA'], sd: [44.4, -100.2, 'South Dakota, USA'],
  tennessee: [35.8, -86.4, 'Tennessee, USA'], tn: [35.8, -86.4, 'Tennessee, USA'],
  texas: [31.5, -99.3, 'Texas, USA'], tx: [31.5, -99.3, 'Texas, USA'],
  utah: [39.3, -111.7, 'Utah, USA'], ut: [39.3, -111.7, 'Utah, USA'],
  vermont: [44.0, -72.7, 'Vermont, USA'], vt: [44.0, -72.7, 'Vermont, USA'],
  virginia: [37.5, -78.8, 'Virginia, USA'], va: [37.5, -78.8, 'Virginia, USA'],
  washington: [47.4, -120.5, 'Washington, USA'], wa: [47.4, -120.5, 'Washington, USA'],
  'west virginia': [38.6, -80.6, 'West Virginia, USA'], wv: [38.6, -80.6, 'West Virginia, USA'],
  wisconsin: [44.5, -89.8, 'Wisconsin, USA'], wi: [44.5, -89.8, 'Wisconsin, USA'],
  wyoming: [43.0, -107.6, 'Wyoming, USA'], wy: [43.0, -107.6, 'Wyoming, USA'],
  'district of columbia': [38.9, -77.04, 'Washington, DC'], dc: [38.9, -77.04, 'Washington, DC'],
};

const CITY_COORDS = [
  // United States — Cities, Suburbs, Parks & Landmarks
  ['denver', 39.739, -104.99, 'Denver, CO'],
  ['aurora, co', 39.729, -104.832, 'Aurora, CO'],
  ['aurora, colorado', 39.729, -104.832, 'Aurora, CO'],
  ['lakewood', 39.705, -105.081, 'Lakewood, CO'],
  ['littleton', 39.613, -105.017, 'Littleton, CO'],
  ['arvada', 39.803, -105.087, 'Arvada, CO'],
  ['thornton', 39.868, -104.972, 'Thornton, CO'],
  ['westminster', 39.837, -105.037, 'Westminster, CO'],
  ['centennial', 39.581, -104.877, 'Centennial, CO'],
  ['broomfield', 39.921, -105.087, 'Broomfield, CO'],
  ['englewood', 39.648, -104.988, 'Englewood, CO'],
  ['wheat ridge', 39.766, -105.077, 'Wheat Ridge, CO'],
  ['highlands ranch', 39.554, -104.969, 'Highlands Ranch, CO'],
  ['parker', 39.519, -104.761, 'Parker, CO'],
  ['castle rock', 39.372, -104.856, 'Castle Rock, CO'],
  ['longmont', 40.167, -105.102, 'Longmont, CO'],
  ['loveland', 40.398, -105.075, 'Loveland, CO'],
  ['golden', 39.756, -105.221, 'Golden, CO'],
  ['fort collins', 40.585, -105.084, 'Fort Collins, CO'],
  ['boulder', 40.015, -105.27, 'Boulder, CO'],
  ['colorado springs', 38.834, -104.821, 'Colorado Springs, CO'],
  ['aspen', 39.191, -106.817, 'Aspen, CO'],
  ['vail', 39.64, -106.374, 'Vail, CO'],
  ['breckenridge', 39.482, -106.038, 'Breckenridge, CO'],
  ['estes park', 40.377, -105.522, 'Estes Park, CO'],
  ['moab', 38.573, -109.55, 'Moab, UT'],
  ['arches', 38.733, -109.593, 'Arches National Park, UT'],
  ['bryce canyon', 37.593, -112.187, 'Bryce Canyon, UT'],
  ['zion', 37.298, -113.026, 'Zion National Park, UT'],
  ['salt lake city', 40.761, -111.891, 'Salt Lake City, UT'],
  ['park city', 40.646, -111.498, 'Park City, UT'],
  ['grand canyon', 36.107, -112.113, 'Grand Canyon, AZ'],
  ['phoenix', 33.448, -112.074, 'Phoenix, AZ'],
  ['scottsdale', 33.494, -111.926, 'Scottsdale, AZ'],
  ['gilbert', 33.353, -111.789, 'Gilbert, AZ'],
  ['mesa', 33.415, -111.831, 'Mesa, AZ'],
  ['chandler', 33.306, -111.841, 'Chandler, AZ'],
  ['tempe', 33.426, -111.94, 'Tempe, AZ'],
  ['sedona', 34.87, -111.761, 'Sedona, AZ'],
  ['flagstaff', 35.198, -111.651, 'Flagstaff, AZ'],
  ['tucson', 32.223, -110.975, 'Tucson, AZ'],
  ['las vegas', 36.169, -115.14, 'Las Vegas, NV'],
  ['reno', 39.53, -119.814, 'Reno, NV'],
  ['lake tahoe', 39.097, -120.032, 'Lake Tahoe, CA/NV'],
  ['yosemite', 37.865, -119.538, 'Yosemite, CA'],
  ['san francisco', 37.775, -122.419, 'San Francisco, CA'],
  ['oakland', 37.804, -122.271, 'Oakland, CA'],
  ['san jose', 37.338, -121.886, 'San Jose, CA'],
  ['sacramento', 38.582, -121.494, 'Sacramento, CA'],
  ['foresthill', 39.02, -120.818, 'Foresthill, CA'],
  ['auburn', 38.897, -121.077, 'Auburn, CA'],
  ['petaluma', 38.232, -122.637, 'Petaluma, CA'],
  ['napa', 38.298, -122.287, 'Napa Valley, CA'],
  ['monterey', 36.6, -121.895, 'Monterey, CA'],
  ['burbank', 34.181, -118.309, 'Burbank, CA'],
  ['pasadena', 34.148, -118.145, 'Pasadena, CA'],
  ['glendale', 34.143, -118.255, 'Glendale, CA'],
  ['long beach', 33.77, -118.194, 'Long Beach, CA'],
  ['anaheim', 33.836, -117.914, 'Anaheim, CA'],
  ['los angeles', 34.052, -118.244, 'Los Angeles, CA'],
  ['san diego', 32.716, -117.161, 'San Diego, CA'],
  ['santa barbara', 34.421, -119.698, 'Santa Barbara, CA'],
  ['seattle', 47.606, -122.332, 'Seattle, WA'],
  ['portland', 45.515, -122.678, 'Portland, OR'],
  ['yellowstone', 44.428, -110.588, 'Yellowstone, WY'],
  ['jackson hole', 43.48, -110.762, 'Jackson Hole, WY'],
  ['bozeman', 45.677, -111.043, 'Bozeman, MT'],
  ['glacier national park', 48.759, -113.787, 'Glacier National Park, MT'],
  ['santa fe', 35.687, -105.938, 'Santa Fe, NM'],
  ['albuquerque', 35.084, -106.65, 'Albuquerque, NM'],
  ['la grange park', 41.832, -87.868, 'La Grange Park, IL'],
  ['la grange', 41.805, -87.869, 'La Grange, IL'],
  ['riverside', 41.835, -87.823, 'Riverside, IL'],
  ['oak park', 41.885, -87.785, 'Oak Park, IL'],
  ['river forest', 41.898, -87.814, 'River Forest, IL'],
  ['berwyn', 41.851, -87.794, 'Berwyn, IL'],
  ['elmhurst', 41.899, -87.94, 'Elmhurst, IL'],
  ['hinsdale', 41.801, -87.937, 'Hinsdale, IL'],
  ['western springs', 41.809, -87.901, 'Western Springs, IL'],
  ['downers grove', 41.809, -88.011, 'Downers Grove, IL'],
  ['wheaton', 41.866, -88.107, 'Wheaton, IL'],
  ['orland park', 41.63, -87.854, 'Orland Park, IL'],
  ['palos heights', 41.668, -87.796, 'Palos Heights, IL'],
  ['willowbrook', 41.77, -87.936, 'Willowbrook, IL'],
  ['grayslake', 42.344, -88.042, 'Grayslake, IL'],
  ['gurnee', 42.37, -87.902, 'Gurnee, IL'],
  ['lindenhurst', 42.411, -88.027, 'Lindenhurst, IL'],
  ['des plaines', 42.033, -87.883, 'Des Plaines, IL'],
  ['palatine', 42.11, -88.034, 'Palatine, IL'],
  ['mount prospect', 42.066, -87.937, 'Mount Prospect, IL'],
  ['wheeling', 42.139, -87.929, 'Wheeling, IL'],
  ['streamwood', 42.025, -88.178, 'Streamwood, IL'],
  ['hanover park', 41.999, -88.145, 'Hanover Park, IL'],
  ['algonquin', 42.166, -88.294, 'Algonquin, IL'],
  ['bartlett', 41.995, -88.185, 'Bartlett, IL'],
  ['elk grove', 42.004, -87.97, 'Elk Grove Village, IL'],
  ['park ridge', 42.011, -87.841, 'Park Ridge, IL'],
  ['skokie', 42.032, -87.742, 'Skokie, IL'],
  ['brookfield', 41.823, -87.848, 'Brookfield, IL'],
  ['cicero', 41.846, -87.754, 'Cicero, IL'],
  ['aurora', 41.761, -88.32, 'Aurora, IL'],
  ['joliet', 41.525, -88.082, 'Joliet, IL'],
  ['rockford', 42.271, -89.094, 'Rockford, IL'],
  ['springfield', 39.782, -89.65, 'Springfield, IL'],
  ['chicago', 41.878, -87.63, 'Chicago, IL'],
  ['evanston', 42.045, -87.688, 'Evanston, IL'],
  ['naperville', 41.751, -88.153, 'Naperville, IL'],
  ['peoria', 40.694, -89.589, 'Peoria, IL'],
  ['elkhart', 41.682, -85.977, 'Elkhart, IN'],
  ['mishawaka', 41.662, -86.159, 'Mishawaka, IN'],
  ['goshen', 41.582, -85.834, 'Goshen, IN'],
  ['wakarusa', 41.534, -86.017, 'Wakarusa, IN'],
  ['new castle', 39.929, -85.37, 'New Castle, IN'],
  ['shelbyville', 39.521, -85.777, 'Shelbyville, IN'],
  ['south bend', 41.676, -86.252, 'South Bend, IN'],
  ['indianapolis', 39.768, -86.158, 'Indianapolis, IN'],
  ['fort wayne', 41.079, -85.139, 'Fort Wayne, IN'],
  ['dollar bay', 47.12, -88.514, 'Dollar Bay, MI'],
  ['houghton', 47.121, -88.569, 'Houghton, MI'],
  ['detroit', 42.331, -83.046, 'Detroit, MI'],
  ['ann arbor', 42.281, -83.743, 'Ann Arbor, MI'],
  ['grand rapids', 42.963, -85.668, 'Grand Rapids, MI'],
  ['milwaukee', 43.039, -87.907, 'Milwaukee, WI'],
  ['madison', 43.073, -89.401, 'Madison, WI'],
  ['minneapolis', 44.978, -93.265, 'Minneapolis, MN'],
  ['st paul', 44.954, -93.09, 'St. Paul, MN'],
  ['st. paul', 44.954, -93.09, 'St. Paul, MN'],
  ['des moines', 41.587, -93.625, 'Des Moines, IA'],
  ['cedar rapids', 41.978, -91.666, 'Cedar Rapids, IA'],
  ['omaha', 41.257, -95.935, 'Omaha, NE'],
  ['kansas city', 39.099, -94.579, 'Kansas City, MO'],
  ['st louis', 38.627, -90.199, 'St. Louis, MO'],
  ['st. louis', 38.627, -90.199, 'St. Louis, MO'],
  ['cleveland', 41.499, -81.694, 'Cleveland, OH'],
  ['columbus', 39.961, -82.999, 'Columbus, OH'],
  ['cincinnati', 39.103, -84.512, 'Cincinnati, OH'],
  ['pittsburgh', 40.441, -79.996, 'Pittsburgh, PA'],
  ['lewisburg', 40.964, -76.884, 'Lewisburg, PA'],
  ['philadelphia', 39.953, -75.165, 'Philadelphia, PA'],
  ['new york', 40.713, -74.006, 'New York, NY'],
  ['manhattan', 40.783, -73.971, 'Manhattan, NY'],
  ['brooklyn', 40.678, -73.944, 'Brooklyn, NY'],
  ['long island', 40.789, -73.135, 'Long Island, NY'],
  ['buffalo', 42.886, -78.878, 'Buffalo, NY'],
  ['boston', 42.36, -71.059, 'Boston, MA'],
  ['providence', 41.824, -71.413, 'Providence, RI'],
  ['baltimore', 39.29, -76.612, 'Baltimore, MD'],
  ['accident, md', 39.629, -79.32, 'Accident, MD'],
  ['accident, maryland', 39.629, -79.32, 'Accident, MD'],
  ['washington dc', 38.907, -77.037, 'Washington, DC'],
  ['washington, dc', 38.907, -77.037, 'Washington, DC'],
  ['richmond', 37.541, -77.436, 'Richmond, VA'],
  ['charlotte', 35.227, -80.843, 'Charlotte, NC'],
  ['raleigh', 35.78, -78.638, 'Raleigh, NC'],
  ['garner', 35.711, -78.614, 'Garner, NC'],
  ['charleston', 32.776, -79.931, 'Charleston, SC'],
  ['savannah', 32.081, -81.091, 'Savannah, GA'],
  ['atlanta', 33.749, -84.388, 'Atlanta, GA'],
  ['nashville', 36.163, -86.782, 'Nashville, TN'],
  ['memphis', 35.15, -90.049, 'Memphis, TN'],
  ['new orleans', 29.951, -90.072, 'New Orleans, LA'],
  ['debary', 28.882, -81.309, 'DeBary, FL'],
  ['deltona', 28.901, -81.264, 'Deltona, FL'],
  ['sanford', 28.803, -81.269, 'Sanford, FL'],
  ['daytona beach', 29.211, -81.023, 'Daytona Beach, FL'],
  ['winter park', 28.6, -81.339, 'Winter Park, FL'],
  ['belleair', 27.936, -82.806, 'Belleair, FL'],
  ['clearwater', 27.966, -82.8, 'Clearwater, FL'],
  ['odessa', 28.183, -82.568, 'Odessa, FL'],
  ['fort myers', 26.641, -81.872, 'Fort Myers, FL'],
  ['cape coral', 26.563, -81.95, 'Cape Coral, FL'],
  ['naples', 26.142, -81.795, 'Naples, FL'],
  ['sarasota', 27.336, -82.531, 'Sarasota, FL'],
  ['st. petersburg', 27.768, -82.64, 'St. Petersburg, FL'],
  ['jacksonville', 30.332, -81.656, 'Jacksonville, FL'],
  ['fort lauderdale', 26.122, -80.137, 'Fort Lauderdale, FL'],
  ['west palm beach', 26.715, -80.053, 'West Palm Beach, FL'],
  ['orlando', 28.538, -81.379, 'Orlando, FL'],
  ['tampa', 27.951, -82.457, 'Tampa, FL'],
  ['miami', 25.762, -80.192, 'Miami, FL'],
  ['key west', 24.555, -81.78, 'Key West, FL'],
  ['austin', 30.267, -97.743, 'Austin, TX'],
  ['dallas', 32.777, -96.797, 'Dallas, TX'],
  ['houston', 29.76, -95.37, 'Houston, TX'],
  ['san antonio', 29.424, -98.494, 'San Antonio, TX'],
  ['honolulu', 21.307, -157.858, 'Honolulu, HI'],
  ['maui', 20.798, -156.332, 'Maui, HI'],
  ['anchorage', 61.218, -149.9, 'Anchorage, AK'],
  // Canada & Mexico
  ['toronto', 43.653, -79.383, 'Toronto, Canada'],
  ['montreal', 45.502, -73.567, 'Montreal, Canada'],
  ['vancouver', 49.283, -123.121, 'Vancouver, Canada'],
  ['banff', 51.178, -115.571, 'Banff, Canada'],
  ['calgary', 51.045, -114.072, 'Calgary, Canada'],
  ['ottawa', 45.421, -75.697, 'Ottawa, Canada'],
  ['quebec city', 46.814, -71.208, 'Quebec City, Canada'],
  ['mexico city', 19.433, -99.133, 'Mexico City, Mexico'],
  ['san antonio tlayapacan', 20.293, -103.226, 'Lake Chapala, Mexico'],
  ['chapala', 20.296, -103.187, 'Lake Chapala, Mexico'],
  ['guadalajara', 20.66, -103.35, 'Guadalajara, Mexico'],
  ['jalisco', 20.66, -103.35, 'Jalisco, Mexico'],
  ['cancun', 21.162, -86.852, 'Cancun, Mexico'],
  ['cabo san lucas', 22.891, -109.917, 'Cabo San Lucas, Mexico'],
  // Europe, Ireland & UK (all major Irish counties & towns!)
  ['dublin', 53.35, -6.26, 'Dublin, Ireland'],
  ['cork', 51.898, -8.476, 'Cork, Ireland'],
  ['galway', 53.271, -9.057, 'Galway, Ireland'],
  ['limerick', 52.664, -8.627, 'Limerick, Ireland'],
  ['kerry', 52.154, -9.567, 'County Kerry, Ireland'],
  ['mayo', 53.9, -9.3, 'County Mayo, Ireland'],
  ['clare', 52.843, -8.986, 'County Clare, Ireland'],
  ['tipperary', 52.473, -8.162, 'County Tipperary, Ireland'],
  ['kilkenny', 52.654, -7.245, 'County Kilkenny, Ireland'],
  ['wexford', 52.337, -6.463, 'County Wexford, Ireland'],
  ['waterford', 52.259, -7.11, 'County Waterford, Ireland'],
  ['donegal', 54.654, -8.11, 'County Donegal, Ireland'],
  ['sligo', 54.277, -8.476, 'County Sligo, Ireland'],
  ['roscommon', 53.631, -8.189, 'County Roscommon, Ireland'],
  ['offaly', 53.274, -7.493, 'County Offaly, Ireland'],
  ['laois', 53.034, -7.3, 'County Laois, Ireland'],
  ['meath', 53.653, -6.681, 'County Meath, Ireland'],
  ['kildare', 53.159, -6.91, 'County Kildare, Ireland'],
  ['wicklow', 52.981, -6.045, 'County Wicklow, Ireland'],
  ['cavan', 53.991, -7.36, 'County Cavan, Ireland'],
  ['monaghan', 54.249, -6.968, 'County Monaghan, Ireland'],
  ['louth', 53.925, -6.489, 'County Louth, Ireland'],
  ['longford', 53.727, -7.793, 'County Longford, Ireland'],
  ['westmeath', 53.526, -7.339, 'County Westmeath, Ireland'],
  ['carlow', 52.841, -6.926, 'County Carlow, Ireland'],
  ['leitrim', 54.115, -8.0, 'County Leitrim, Ireland'],
  ['antrim', 54.719, -6.207, 'County Antrim, Northern Ireland'],
  ['armagh', 54.35, -6.653, 'County Armagh, Northern Ireland'],
  ['tyrone', 54.6, -7.3, 'County Tyrone, Northern Ireland'],
  ['belfast', 54.597, -5.93, 'Belfast, Northern Ireland'],
  ['london', 51.507, -0.128, 'London, England'],
  ['liverpool', 53.408, -2.992, 'Liverpool, England'],
  ['manchester', 53.481, -2.243, 'Manchester, England'],
  ['birmingham', 52.486, -1.89, 'Birmingham, England'],
  ['bristol', 51.455, -2.588, 'Bristol, England'],
  ['york', 53.96, -1.08, 'York, England'],
  ['edinburgh', 55.953, -3.188, 'Edinburgh, Scotland'],
  ['glasgow', 55.864, -4.252, 'Glasgow, Scotland'],
  ['cardiff', 51.482, -3.179, 'Cardiff, Wales'],
  ['paris', 48.857, 2.352, 'Paris, France'],
  ['lyon', 45.764, 4.836, 'Lyon, France'],
  ['nice', 43.71, 7.262, 'Nice, France'],
  ['rome', 41.903, 12.496, 'Rome, Italy'],
  ['florence', 43.77, 11.256, 'Florence, Italy'],
  ['venice', 45.441, 12.316, 'Venice, Italy'],
  ['milan', 45.464, 9.19, 'Milan, Italy'],
  ['naples', 40.852, 14.268, 'Naples, Italy'],
  ['palermo', 38.116, 13.362, 'Palermo, Italy'],
  ['berlin', 52.52, 13.405, 'Berlin, Germany'],
  ['munich', 48.135, 11.582, 'Munich, Germany'],
  ['frankfurt', 50.111, 8.682, 'Frankfurt, Germany'],
  ['hamburg', 53.551, 9.994, 'Hamburg, Germany'],
  ['cologne', 50.938, 6.96, 'Cologne, Germany'],
  ['stuttgart', 48.776, 9.183, 'Stuttgart, Germany'],
  ['repelen', 51.471, 6.605, 'Repelen, Moers, Germany'],
  ['moers', 51.451, 6.626, 'Moers, Germany'],
  ['halle', 51.497, 11.969, 'Halle, Germany'],
  ['saarholzbach', 49.498, 6.652, 'Saarhölzbach, Saarland, Germany'],
  ['saarhölzbach', 49.498, 6.652, 'Saarhölzbach, Saarland, Germany'],
  ['saarland', 49.396, 7.023, 'Saarland, Germany'],
  ['vienna', 48.208, 16.374, 'Vienna, Austria'],
  ['zurich', 47.377, 8.542, 'Zurich, Switzerland'],
  ['geneva', 46.204, 6.143, 'Geneva, Switzerland'],
  ['amsterdam', 52.368, 4.904, 'Amsterdam, Netherlands'],
  ['brussels', 50.85, 4.352, 'Brussels, Belgium'],
  ['madrid', 40.417, -3.704, 'Madrid, Spain'],
  ['barcelona', 41.387, 2.169, 'Barcelona, Spain'],
  ['lisbon', 38.722, -9.139, 'Lisbon, Portugal'],
  ['prague', 50.076, 14.438, 'Prague, Czechia'],
  ['budapest', 47.498, 19.04, 'Budapest, Hungary'],
  ['valletta', 35.899, 14.515, 'Valletta, Malta'],
  ['warsaw', 52.23, 21.012, 'Warsaw, Poland'],
  ['krakow', 50.065, 19.945, 'Krakow, Poland'],
  ['stockholm', 59.329, 18.069, 'Stockholm, Sweden'],
  ['oslo', 59.914, 10.752, 'Oslo, Norway'],
  ['copenhagen', 55.676, 12.568, 'Copenhagen, Denmark'],
  ['reykjavik', 64.147, -21.943, 'Reykjavik, Iceland'],
  ['athens', 37.984, 23.728, 'Athens, Greece'],
  ['istanbul', 41.008, 28.978, 'Istanbul, Turkey'],
  // Additional US regional towns & counties
  ['brookville', 41.161, -79.083, 'Brookville, PA'],
  ['blairsville', 40.431, -79.261, 'Blairsville, PA'],
  ['lewistown', 40.599, -77.571, 'Lewistown, PA'],
  ['cuyahoga', 41.434, -81.676, 'Cuyahoga County, OH'],
  ['hammond', 41.583, -87.5, 'Hammond, IN'],
  ['evanston', 42.045, -87.688, 'Evanston, IL'],
  ['de kalb', 41.929, -88.75, 'DeKalb, IL'],
  ['dekalb', 41.929, -88.75, 'DeKalb, IL'],
  ['unity village', 38.948, -94.404, 'Unity Village, MO'],
  ['carson city', 39.164, -119.767, 'Carson City, NV'],
  ['atascadero', 35.489, -120.671, 'Atascadero, CA'],
  ['san bernardino', 34.108, -117.29, 'San Bernardino, CA'],
  // Africa, Asia, Oceania & South America
  ['nairobi', -1.292, 36.822, 'Nairobi, Kenya'],
  ['serengeti', -2.333, 34.833, 'Serengeti, Tanzania'],
  ['arusha', -3.387, 36.683, 'Arusha, Tanzania'],
  ['masai mara', -1.493, 35.144, 'Masai Mara, Kenya'],
  ['cape town', -33.925, 18.424, 'Cape Town, South Africa'],
  ['johannesburg', -26.204, 28.047, 'Johannesburg, South Africa'],
  ['kruger', -23.988, 31.555, 'Kruger National Park, South Africa'],
  ['cairo', 30.044, 31.236, 'Cairo, Egypt'],
  ['marrakech', 31.63, -7.981, 'Marrakech, Morocco'],
  ['tokyo', 35.676, 139.65, 'Tokyo, Japan'],
  ['kyoto', 35.012, 135.768, 'Kyoto, Japan'],
  ['osaka', 34.694, 135.502, 'Osaka, Japan'],
  ['seoul', 37.567, 126.978, 'Seoul, South Korea'],
  ['singapore', 1.352, 103.82, 'Singapore'],
  ['bangkok', 13.756, 100.502, 'Bangkok, Thailand'],
  ['hong kong', 22.319, 114.169, 'Hong Kong'],
  ['beijing', 39.904, 116.407, 'Beijing, China'],
  ['shanghai', 31.23, 121.474, 'Shanghai, China'],
  ['sydney', -33.869, 151.209, 'Sydney, Australia'],
  ['melbourne', -37.814, 144.963, 'Melbourne, Australia'],
  ['auckland', -36.849, 174.763, 'Auckland, New Zealand'],
  ['queenstown', -45.031, 168.663, 'Queenstown, New Zealand'],
  ['buenos aires', -34.604, -58.382, 'Buenos Aires, Argentina'],
  ['rio de janeiro', -22.907, -43.173, 'Rio de Janeiro, Brazil'],
  ['lima', -12.046, -77.043, 'Lima, Peru'],
  ['cusco', -13.532, -71.968, 'Cusco, Peru'],
  ['machu picchu', -13.163, -72.545, 'Machu Picchu, Peru'],
];

const COUNTRY_COORDS = [
  ['ireland', 53.4, -8.2, 'Ireland'],
  ['eire', 53.4, -8.2, 'Ireland'],
  ['éire', 53.4, -8.2, 'Ireland'],
  ['germany', 51.1, 10.4, 'Germany'],
  ['deutschland', 51.1, 10.4, 'Germany'],
  ['allemagne', 51.1, 10.4, 'Germany'],
  ['prussia', 52.5, 13.4, 'Prussia / Germany'],
  ['bavaria', 48.8, 11.5, 'Bavaria, Germany'],
  ['england', 52.4, -1.5, 'England'],
  ['scotland', 56.5, -4.2, 'Scotland'],
  ['wales', 52.1, -3.8, 'Wales'],
  ['united kingdom', 54.0, -2.5, 'United Kingdom'],
  ['great britain', 54.0, -2.5, 'Great Britain'],
  ['france', 46.6, 2.2, 'France'],
  ['italy', 42.8, 12.6, 'Italy'],
  ['italia', 42.8, 12.6, 'Italy'],
  ['sicily', 37.6, 14.0, 'Sicily, Italy'],
  ['malta', 35.9, 14.4, 'Malta'],
  ['hungary', 47.2, 19.5, 'Hungary'],
  ['russia', 55.8, 37.6, 'Russia'],
  ['belgium', 50.5, 4.5, 'Belgium'],
  ['czechia', 49.8, 15.5, 'Czechia'],
  ['bohemia', 50.1, 14.4, 'Bohemia, Czechia'],
  ['poland', 52.0, 19.1, 'Poland'],
  ['netherlands', 52.1, 5.3, 'Netherlands'],
  ['holland', 52.2, 4.9, 'Netherlands'],
  ['sweden', 60.1, 18.6, 'Sweden'],
  ['norway', 60.5, 8.5, 'Norway'],
  ['denmark', 56.2, 9.5, 'Denmark'],
  ['switzerland', 46.8, 8.2, 'Switzerland'],
  ['suisse', 46.8, 8.2, 'Switzerland'],
  ['austria', 47.5, 14.5, 'Austria'],
  ['österreich', 47.5, 14.5, 'Austria'],
  ['spain', 40.4, -3.7, 'Spain'],
  ['españa', 40.4, -3.7, 'Spain'],
  ['portugal', 39.4, -8.2, 'Portugal'],
  ['greece', 39.1, 21.8, 'Greece'],
  ['iceland', 64.9, -19.0, 'Iceland'],
  ['canada', 56.1, -106.3, 'Canada'],
  ['ontario', 44.5, -79.4, 'Ontario, Canada'],
  ['quebec', 46.8, -71.2, 'Quebec, Canada'],
  ['mexico', 23.6, -102.5, 'Mexico'],
  ['kenya', -0.02, 37.9, 'Kenya'],
  ['tanzania', -6.37, 34.89, 'Tanzania'],
  ['south africa', -30.56, 22.94, 'South Africa'],
  ['egypt', 26.82, 30.8, 'Egypt'],
  ['japan', 36.2, 138.25, 'Japan'],
  ['china', 35.86, 104.2, 'China'],
  ['india', 20.59, 78.96, 'India'],
  ['australia', -25.27, 133.78, 'Australia'],
  ['new zealand', -40.9, 174.89, 'New Zealand'],
  ['brazil', -14.24, -51.93, 'Brazil'],
  ['peru', -9.19, -75.02, 'Peru'],
  ['argentina', -38.42, -63.62, 'Argentina'],
  ['united states', 39.8, -98.6, 'United States'],
  ['usa', 39.8, -98.6, 'United States'],
];

// Middle-earth percentage coordinates (0-100) for canonical Shire Demo Atlas & Quests
const MIDDLE_EARTH_PLACES = [
  ['bag end', 15, 48, 'Bag End, Hobbiton'],
  ['party field', 15.4, 48.8, 'Bag End, Hobbiton'],
  ['hobbiton', 16, 50, 'Hobbiton, Westfarthing'],
  ['green dragon', 18.8, 52.8, 'Bywater, The Shire'],
  ['bywater', 19, 53, 'Bywater, The Shire'],
  ['michel delving', 10, 52, 'Michel Delving, Westfarthing'],
  ['tuckborough', 17, 60, 'Tuckborough, Great Smials'],
  ['great smials', 17, 60, 'Great Smials, Tuckborough'],
  ['undertowers', 7.4, 50, 'Undertowers, Westmarch'],
  ['westmarch', 7.4, 50, 'Undertowers, Westmarch'],
  ['buckland', 25.5, 56, 'Buckland, Eastfarthing'],
  ['brandy hall', 26.2, 57.5, 'Brandy Hall, Buckland'],
  ['crickhollow', 25.8, 54.8, 'Crickhollow, Buckland'],
  ['longbottom', 22, 68, 'Longbottom, Southfarthing'],
  ['budgeford', 23, 47, 'Budgeford, Eastfarthing'],
  ['whitwell', 15.2, 56.5, 'Whitwell, The Shire'],
  ['hardbottle', 19.5, 65, 'Hardbottle, Southfarthing'],
  ['scary', 21, 40, 'Scary, Northfarthing'],
  ['northfarthing', 19, 41, 'Northfarthing, The Shire'],
  ['westfarthing', 13, 51, 'Westfarthing, The Shire'],
  ['eastfarthing', 22.5, 52, 'Eastfarthing, The Shire'],
  ['southfarthing', 20, 66, 'Southfarthing, The Shire'],
  ['old forest', 28.5, 58.5, 'Old Forest'],
  ['barrow-downs', 31, 56, 'Barrow-downs'],
  ['bree', 34, 48, 'Bree'],
  ['weathertop', 39, 46.5, 'Weathertop (Amon Sûl)'],
  ['amon sul', 39, 46.5, 'Weathertop (Amon Sûl)'],
  ['trollshaws', 43, 45, 'Trollshaws'],
  ['rivendell', 47, 44, 'Rivendell (Imladris)'],
  ['imladris', 47, 44, 'Rivendell (Imladris)'],
  ['goblin-town', 51.2, 40.5, 'High Pass, Misty Mountains'],
  ['high pass', 51.2, 40.5, 'High Pass, Misty Mountains'],
  ['moria', 50.8, 55.5, 'Moria (Khazad-dûm)'],
  ['khazad-dum', 50.8, 55.5, 'Moria (Khazad-dûm)'],
  ['misty mountains', 51, 47, 'Misty Mountains'],
  ['carrock', 58.8, 36, 'The Carrock, Anduin'],
  ['beorn', 60, 36.5, 'Beorn’s Hall, Vales of Anduin'],
  ['lothlorien', 56.5, 56.5, 'Lothlórien'],
  ['lorien', 56.5, 56.5, 'Lothlórien'],
  ['caras galadhon', 56.5, 56.5, 'Caras Galadhon, Lothlórien'],
  ['fangorn', 55, 64, 'Fangorn Forest'],
  ['isengard', 49.5, 67.5, 'Isengard (Orthanc)'],
  ['orthanc', 49.5, 67.5, 'Isengard (Orthanc)'],
  ['helm', 53.5, 72.5, 'Helm’s Deep, Rohan'],
  ['woodland realm', 75.5, 33.8, 'Halls of Thranduil, Mirkwood'],
  ['thranduil', 75.5, 33.8, 'Halls of Thranduil, Mirkwood'],
  ['mirkwood', 68.5, 39, 'Mirkwood'],
  ['esgaroth', 83.2, 38.2, 'Lake-town (Esgaroth)'],
  ['lake-town', 83.2, 38.2, 'Lake-town (Esgaroth)'],
  ['dale', 87.2, 29.8, 'Dale'],
  ['erebor', 87, 27, 'Erebor (Lonely Mountain)'],
  ['lonely mountain', 87, 27, 'Erebor (Lonely Mountain)'],
  ['argonath', 66.5, 68.5, 'The Argonath, Anduin'],
  ['rauros', 66.8, 69.5, 'Falls of Rauros'],
  ['edoras', 59, 71, 'Edoras, Rohan'],
  ['rohan', 59, 70, 'Rohan'],
  ['pelennor', 75.4, 81, 'Pelennor Fields, Gondor'],
  ['minas tirith', 74.8, 81, 'Minas Tirith, Gondor'],
  ['osgiliath', 76.6, 81.2, 'Osgiliath, Gondor'],
  ['ithilien', 78.5, 81.5, 'Ithilien, Gondor'],
  ['gondor', 74.8, 81, 'Minas Tirith, Gondor'],
  ['mount doom', 87.2, 81.8, 'Mount Doom (Orodruin)'],
  ['orodruin', 87.2, 81.8, 'Mount Doom (Orodruin)'],
  ['barad-dur', 91.2, 80.5, 'Barad-dûr, Mordor'],
  ['mordor', 88, 83, 'Mordor'],
  ['grey havens', 5.5, 48, 'Grey Havens (Mithlond)'],
  ['mithlond', 5.5, 48, 'Grey Havens (Mithlond)'],
  ['undying lands', 2.2, 48.5, 'West over Sea (From Grey Havens)'],
  ['the shire', 17, 52, 'The Shire'],
];

/* ---------- Geocoding & Great-Circle Distance ---------- */

export function haversineMiles(lat1, lng1, lat2, lng2) {
  const R = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function geocodePlace(placeStr) {
  const raw = String(placeStr || '').trim();
  if (!raw) return null;

  // 1. Explicit lat, lng string (e.g. "39.7392, -104.9903")
  const coordMatch = raw.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lng = parseFloat(coordMatch[2]);
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      const near = nearestKnownPlace(lat, lng);
      return { lat, lng, label: near || `${lat.toFixed(3)}, ${lng.toFixed(3)}`, confidence: 'exact', fictional: false };
    }
  }

  const lower = raw.toLowerCase().replace(/\s+/g, ' ');

  // 2. Middle-earth places (so Shire Vault works cleanly on Migration Atlas & Trips!)
  for (const [key, x, y, label] of MIDDLE_EARTH_PLACES) {
    if (lower.includes(key)) {
      return { lat: null, lng: null, x, y, label, confidence: 'shire', fictional: true };
    }
  }

  const parts = lower.split(',').map(p => p.replace(/\b(usa|u\.s\.a\.|united states of america|united states)\b/g, '').replace(/\d{5}(-\d{4})?/g, '').trim()).filter(Boolean);
  let explicitUsState = null;
  for (let i = parts.length - 1; i >= 0; i--) {
    const tok = parts[i];
    if (US_STATE_COORDS[tok]) { explicitUsState = US_STATE_COORDS[tok]; break; }
    for (const [k, coords] of Object.entries(US_STATE_COORDS)) {
      if (k.length > 2 && new RegExp(`\\b${k}\\b`).test(tok)) { explicitUsState = coords; break; }
    }
    if (explicitUsState) break;
  }

  // 3. Specific City / National Park match (word-boundary & state/country guarded)
  for (const [key, lat, lng, label] of CITY_COORDS) {
    const idx = lower.indexOf(key);
    if (idx === -1) continue;
    const before = idx === 0 ? ' ' : lower[idx - 1];
    const after = idx + key.length >= lower.length ? ' ' : lower[idx + key.length];
    if (/[a-z]/.test(before) || /[a-z]/.test(after)) continue;

    // Guard against same-name cities in a different explicitly-named state or country (e.g. "Naples, Italy" vs "Naples, FL")
    const lblStateAbbr = label.match(/,\s*([A-Z]{2})(?:\/[A-Z]{2})?$/)?.[1]?.toLowerCase() || null;
    if (lblStateAbbr) {
      if (explicitUsState && US_STATE_COORDS[lblStateAbbr]?.[2] !== explicitUsState[2]) continue;
      if (!explicitUsState && /\b(italy|ireland|england|scotland|wales|germany|france|canada|australia|mexico|spain|poland)\b/.test(lower)) continue;
    } else if (explicitUsState) {
      // Non-US city matched while explicit US state is present (e.g. "Dublin, Ohio" vs "Dublin, Ireland")
      continue;
    }
    return { lat, lng, label, confidence: 'city', fictional: false };
  }

  // 4. US State match (by full name or comma-delimited 2-letter abbreviation)
  if (explicitUsState) {
    const [lat, lng, label] = explicitUsState;
    return { lat, lng, label, confidence: 'state', fictional: false };
  }

  // 5. Country match
  for (const [key, lat, lng, label] of COUNTRY_COORDS) {
    if (key === 'england' && lower.includes('new england')) continue;
    const idx = lower.indexOf(key);
    if (idx === -1) continue;
    const before = idx === 0 ? ' ' : lower[idx - 1];
    const after = idx + key.length >= lower.length ? ' ' : lower[idx + key.length];
    if (/[a-z]/.test(before) || /[a-z]/.test(after)) continue;
    return { lat, lng, label, confidence: 'country', fictional: false };
  }

  return null;
}

/**
 * Classifies any geocoded place into hierarchical City / State-or-Region / Country buckets
 * so large family trees (2,600+ people) can be grouped cleanly at City, State/Region, or Country scale.
 */
export function classifyGeoPlace(placeStr, geo) {
  const g = geo || geocodePlace(placeStr);
  if (!g) return null;

  if (g.fictional) {
    const lbl = g.label || 'The Shire';
    let region = 'The Shire';
    let rx = 17; let ry = 52;
    if (/rivendell|bree|trollshaws|grey havens|misty/i.test(lbl)) { region = 'Eriador & Rivendell'; rx = 40; ry = 46; }
    else if (/mirkwood|erebor|lake-town|esgaroth/i.test(lbl)) { region = 'Rhovanion & Erebor'; rx = 78; ry = 35; }
    else if (/gondor|minas tirith|rohan|edoras/i.test(lbl)) { region = 'Rohan & Gondor'; rx = 68; ry = 76; }
    return {
      city: { key: `city:${lbl}`, label: lbl, x: g.x, y: g.y, fictional: true },
      region: { key: `region:${region}`, label: region, x: rx, y: ry, fictional: true },
      country: { key: 'country:Middle-earth', label: 'Middle-earth', x: 46, y: 52, fictional: true },
    };
  }

  const label = g.label || String(placeStr || '').trim() || 'Unknown';
  const city = { key: `city:${label}`, label, lat: g.lat, lng: g.lng, fictional: false };

  // Check if label ends with a US 2-letter state code (e.g. "Chicago, IL" or "Lake Tahoe, CA/NV")
  const usAbbrMatch = label.match(/,\s*([A-Z]{2})(?:\/[A-Z]{2})?$/);
  if (usAbbrMatch && US_STATE_COORDS[usAbbrMatch[1].toLowerCase()]) {
    const [slat, slng, slabel] = US_STATE_COORDS[usAbbrMatch[1].toLowerCase()];
    const stateShort = slabel.replace(/,\s*USA$/i, '');
    return {
      city,
      region: { key: `region:${slabel}`, label: stateShort, lat: slat, lng: slng, fictional: false },
      country: { key: 'country:United States', label: 'United States', lat: 39.8, lng: -98.6, fictional: false },
    };
  }

  // Check if label is already a US State ("Illinois, USA")
  if (/,\s*USA$/i.test(label) || label === 'Washington, DC') {
    const stateShort = label.replace(/,\s*USA$/i, '');
    return {
      city,
      region: { key: `region:${label}`, label: stateShort, lat: g.lat, lng: g.lng, fictional: false },
      country: { key: 'country:United States', label: 'United States', lat: 39.8, lng: -98.6, fictional: false },
    };
  }

  // Check if label has "Place, Country" format (e.g. "County Cork, Ireland", "Toronto, Canada", "London, England")
  const commaParts = label.split(',').map(s => s.trim()).filter(Boolean);
  if (commaParts.length >= 2) {
    const countryPart = commaParts[commaParts.length - 1];
    const cLower = countryPart.toLowerCase();
    let countryCoords = null;
    for (const [ckey, clat, clng, clbl] of COUNTRY_COORDS) {
      if (cLower === ckey || cLower === clbl.toLowerCase()) {
        countryCoords = { lat: clat, lng: clng, label: clbl };
        break;
      }
    }
    if (cLower === 'northern ireland') {
      countryCoords = { lat: 54.6, lng: -6.7, label: 'Northern Ireland' };
    }
    const regionLabel = commaParts.length >= 2 ? label : countryPart;
    const region = { key: `region:${regionLabel}`, label: regionLabel, lat: g.lat, lng: g.lng, fictional: false };
    const country = countryCoords
      ? { key: `country:${countryCoords.label}`, label: countryCoords.label, lat: countryCoords.lat, lng: countryCoords.lng, fictional: false }
      : { key: `country:${countryPart}`, label: countryPart, lat: g.lat, lng: g.lng, fictional: false };
    return { city, region, country };
  }

  // Country-level pin ("Ireland", "Germany", "United States")
  return {
    city,
    region: { key: `region:${label}`, label, lat: g.lat, lng: g.lng, fictional: false },
    country: { key: `country:${label}`, label, lat: g.lat, lng: g.lng, fictional: false },
  };
}

export function nearestKnownPlace(lat, lng, maxMiles = 120) {
  let best = null;
  let bestDist = Infinity;
  for (const [, clat, clng, label] of CITY_COORDS) {
    const d = haversineMiles(lat, lng, clat, clng);
    if (d < bestDist) {
      bestDist = d;
      best = label;
    }
  }
  if (best && bestDist <= maxMiles) {
    return bestDist < 15 ? best : `Near ${best}`;
  }
  return null;
}

/* ---------- Geodesic Great-Circle Arc & Compass Bearing Math ---------- */

/**
 * Computes a spherical great-circle arc (slerp) between two real-world points.
 * Returns GeoJSON-order `[lng, lat]` pairs for MapLibre GL and accurate SVG curves.
 */
export function computeGeodesicArc(lat1, lng1, lat2, lng2, steps = 36) {
  if (
    typeof lat1 !== 'number' || typeof lng1 !== 'number' ||
    typeof lat2 !== 'number' || typeof lng2 !== 'number'
  ) return [];

  const n = Math.max(2, Math.min(96, Math.round(steps)));
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;

  const p1 = toRad(lat1), l1 = toRad(lng1);
  const p2 = toRad(lat2), l2 = toRad(lng2);

  const x1 = Math.cos(p1) * Math.cos(l1);
  const y1 = Math.cos(p1) * Math.sin(l1);
  const z1 = Math.sin(p1);

  const x2 = Math.cos(p2) * Math.cos(l2);
  const y2 = Math.cos(p2) * Math.sin(l2);
  const z2 = Math.sin(p2);

  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);

  if (omega < 1e-5) {
    return [[Number(lng1.toFixed(4)), Number(lat1.toFixed(4))], [Number(lng2.toFixed(4)), Number(lat2.toFixed(4))]];
  }

  const sinOmega = Math.sin(omega);
  const coords = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = Math.sin((1 - t) * omega) / sinOmega;
    const b = Math.sin(t * omega) / sinOmega;
    const x = a * x1 + b * x2;
    const y = a * y1 + b * y2;
    const z = a * z1 + b * z2;
    const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
    const lng = toDeg(Math.atan2(y, x));
    coords.push([Number(lng.toFixed(4)), Number(lat.toFixed(4))]);
  }
  return coords;
}

/**
 * Computes initial forward compass bearing in degrees [0, 360) from point 1 to point 2.
 */
export function computeBearing(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const p1 = toRad(lat1), p2 = toRad(lat2);
  const dL = toRad(lng2 - lng1);
  const y = Math.sin(dL) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dL);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/* ---------- Natural Earth 110m Countries & U.S. 50-State Vector Atlas ---------- */

let geoClipSeq = 0;

function ringOverlapsBounds(ring, bounds) {
  let rMinLng = Infinity, rMaxLng = -Infinity, rMinLat = Infinity, rMaxLat = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const lng = ring[i][0];
    const lat = ring[i][1];
    if (lng < rMinLng) rMinLng = lng;
    if (lng > rMaxLng) rMaxLng = lng;
    if (lat < rMinLat) rMinLat = lat;
    if (lat > rMaxLat) rMaxLat = lat;
  }
  const padLng = 14;
  const padLat = 10;
  return !(
    rMaxLng < bounds.minLng - padLng ||
    rMinLng > bounds.maxLng + padLng ||
    rMaxLat < bounds.minLat - padLat ||
    rMinLat > bounds.maxLat + padLat
  );
}

function ringToSvgPath(ring, width, height, bounds, pad) {
  let d = '';
  for (let i = 0; i < ring.length; i++) {
    const p = projectLatLng(ring[i][1], ring[i][0], width, height, bounds, pad);
    d += `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
  }
  return d ? `${d}Z` : '';
}

export function computeGeoBounds(points = []) {
  const real = points.filter(p => typeof p?.lat === 'number' && typeof p?.lng === 'number');
  if (real.length === 0) {
    return { minLat: -52, maxLat: 72, minLng: -165, maxLng: 175, preset: 'world' };
  }
  let minLat = Math.min(...real.map(p => p.lat));
  let maxLat = Math.max(...real.map(p => p.lat));
  let minLng = Math.min(...real.map(p => p.lng));
  let maxLng = Math.max(...real.map(p => p.lng));

  // If all points are inside Continental US, frame Continental US cleanly!
  if (minLat >= 23 && maxLat <= 51 && minLng >= -128 && maxLng <= -65) {
    const padLat = Math.max(4.5, (maxLat - minLat) * 0.28);
    const padLng = Math.max(7, (maxLng - minLng) * 0.22);
    return {
      minLat: Math.max(20, Math.min(minLat - padLat, 25)),
      maxLat: Math.min(54, Math.max(maxLat + padLat, 49)),
      minLng: Math.max(-130, Math.min(minLng - padLng, -124)),
      maxLng: Math.min(-64, Math.max(maxLng + padLng, -68)),
      preset: 'us',
    };
  }

  // If all points are North America + Europe (classic ancestral migration atlas!)
  if (minLat >= 20 && maxLat <= 68 && minLng >= -135 && maxLng <= 35) {
    return {
      minLat: Math.max(18, minLat - 8),
      maxLat: Math.min(68, maxLat + 8),
      minLng: Math.max(-135, minLng - 12),
      maxLng: Math.min(35, maxLng + 12),
      preset: 'atlantic',
    };
  }

  // Full / custom world framing with generous padding
  const spanLat = Math.max(24, maxLat - minLat);
  const spanLng = Math.max(48, maxLng - minLng);
  return {
    minLat: Math.max(-58, minLat - spanLat * 0.22),
    maxLat: Math.min(76, maxLat + spanLat * 0.22),
    minLng: Math.max(-172, minLng - spanLng * 0.18),
    maxLng: Math.min(178, maxLng + spanLng * 0.18),
    preset: 'world',
  };
}

export function projectLatLng(lat, lng, width, height, bounds, pad = 28) {
  const innerW = Math.max(40, width - pad * 2);
  const innerH = Math.max(40, height - pad * 2);
  const dLng = Math.max(1, bounds.maxLng - bounds.minLng);
  const dLat = Math.max(1, bounds.maxLat - bounds.minLat);

  // Equirectangular cosine correction at mid-latitude for pleasing proportions
  const midLatRad = (((bounds.minLat + bounds.maxLat) / 2) * Math.PI) / 180;
  const cosScale = Math.max(0.45, Math.cos(midLatRad));
  const aspectGeo = (dLng * cosScale) / dLat;
  const aspectBox = innerW / innerH;

  let drawW = innerW;
  let drawH = innerH;
  if (aspectGeo > aspectBox) {
    drawH = innerW / aspectGeo;
  } else {
    drawW = innerH * aspectGeo;
  }
  const offX = pad + (innerW - drawW) / 2;
  const offY = pad + (innerH - drawH) / 2;

  const x = offX + ((lng - bounds.minLng) / dLng) * drawW;
  const y = offY + ((bounds.maxLat - lat) / dLat) * drawH;
  return { x, y };
}

export function renderWorldAtlasSvgLayer(width, height, bounds, opts = {}) {
  const isDark = Boolean(opts.isDark);
  const landFill = opts.landFill || (isDark ? '#1D332B' : '#E7DEC8');
  const landStroke = opts.landStroke || (isDark ? 'rgba(212,178,99,0.34)' : '#B9AA8B');
  const stateStroke = opts.stateStroke || (isDark ? 'rgba(212,178,99,0.22)' : 'rgba(130,115,86,0.38)');
  const gridColor = opts.gridColor || (isDark ? 'rgba(255,255,255,0.08)' : 'rgba(92,80,58,0.12)');
  const pad = opts.pad ?? 28;
  const rx = opts.rx ?? 14;
  const clipId = `geoAtlasClip_${++geoClipSeq}`;

  // Graticule lines every 10 deg for US view or 30 deg for Atlantic/World
  const step = bounds.preset === 'us' ? 10 : 30;
  let grid = `<g stroke="${gridColor}" stroke-width="0.85" stroke-dasharray="3 4" fill="none">`;
  for (let lat = -60; lat <= 75; lat += step) {
    if (lat < bounds.minLat || lat > bounds.maxLat) continue;
    const a = projectLatLng(lat, bounds.minLng, width, height, bounds, pad);
    const b = projectLatLng(lat, bounds.maxLng, width, height, bounds, pad);
    grid += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
  }
  for (let lng = -160; lng <= 160; lng += step) {
    if (lng < bounds.minLng || lng > bounds.maxLng) continue;
    const a = projectLatLng(bounds.minLat, lng, width, height, bounds, pad);
    const b = projectLatLng(bounds.maxLat, lng, width, height, bounds, pad);
    grid += `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"/>`;
  }
  grid += '</g>';

  // Natural Earth 110m World Countries (single compound path for super-fast SVG rendering)
  let worldPathD = '';
  for (const ring of WORLD_COUNTRY_RINGS) {
    if (!ringOverlapsBounds(ring, bounds)) continue;
    worldPathD += ringToSvgPath(ring, width, height, bounds, pad);
  }
  const countriesSvg = worldPathD
    ? `<path class="atlas-countries" d="${worldPathD}" fill="${landFill}" stroke="${landStroke}" stroke-width="${bounds.preset === 'us' ? '1.05' : '0.85'}" stroke-linejoin="round"/>`
    : '';

  // U.S. 50-State Vector Boundaries whenever the United States is visible in the viewport
  let statesSvg = '';
  const usVisible = bounds.minLng < -64 && bounds.maxLng > -170 && bounds.minLat < 52 && bounds.maxLat > 18;
  if (usVisible && Array.isArray(US_STATE_RINGS) && US_STATE_RINGS.length > 0) {
    let statesPathD = '';
    for (const ring of US_STATE_RINGS) {
      if (!ringOverlapsBounds(ring, bounds)) continue;
      statesPathD += ringToSvgPath(ring, width, height, bounds, pad);
    }
    if (statesPathD) {
      statesSvg = `<path class="atlas-us-states" d="${statesPathD}" fill="none" stroke="${stateStroke}" stroke-width="${bounds.preset === 'us' ? '0.85' : '0.55'}" stroke-linejoin="round"/>`;
    }
  }

  // Subtle continental reference labels when zoomed to Atlantic or World scale
  let labels = '';
  if (bounds.preset !== 'us') {
    const refLabels = [
      ['NORTH AMERICA', 46, -101],
      ['EUROPE', 51, 13],
      ['AFRICA', 8, 22],
      ['ASIA', 46, 88],
      ['SOUTH AMERICA', -14, -58],
      ['AUSTRALIA', -25, 134],
    ];
    labels = `<g font-family="Newsreader, Georgia, serif" font-style="italic" font-size="10.5" letter-spacing="1.2" fill="${landStroke}" opacity="0.82" pointer-events="none">`;
    for (const [text, lat, lng] of refLabels) {
      if (lat < bounds.minLat + 2 || lat > bounds.maxLat - 2 || lng < bounds.minLng + 4 || lng > bounds.maxLng - 4) continue;
      const p = projectLatLng(lat, lng, width, height, bounds, pad);
      labels += `<text x="${p.x.toFixed(1)}" y="${p.y.toFixed(1)}" text-anchor="middle">${text}</text>`;
    }
    labels += '</g>';
  }

  return `<defs><clipPath id="${clipId}"><rect x="1" y="1" width="${Math.max(10, width - 2)}" height="${Math.max(10, height - 2)}" rx="${rx}"/></clipPath></defs><g clip-path="url(#${clipId})">${grid}${countriesSvg}${statesSvg}${labels}</g>`;
}

/* ---------- Helper: Convert Geo Stops to Percentage Coords + Real Modes ---------- */

function finalizeGeoTripStops(rawStops) {
  const geoPoints = rawStops.filter(s => typeof s.lat === 'number' && typeof s.lng === 'number');
  const bounds = computeGeoBounds(geoPoints);

  return rawStops.map((st, idx) => {
    let miles = 0;
    let mode = idx === 0
      ? { id: 'home', label: 'Start', emoji: '🏡' }
      : { id: 'drive', label: 'Road Trip', emoji: '🚗' };

    if (idx > 0) {
      const prev = rawStops[idx - 1];
      if (typeof prev.lat === 'number' && typeof st.lat === 'number') {
        miles = Math.round(haversineMiles(prev.lat, prev.lng, st.lat, st.lng));
        let hours = null;
        if (prev._tsMs && st._tsMs && st._tsMs > prev._tsMs) {
          hours = (st._tsMs - prev._tsMs) / 3600000;
        }
        mode = inferTransportMode(miles, hours);
      }
    }

    let x = 14 + (idx * 72) / Math.max(1, rawStops.length - 1);
    let y = 50;
    if (typeof st.lat === 'number' && typeof st.lng === 'number') {
      const proj = projectLatLng(st.lat, st.lng, 100, 100, bounds, 9);
      x = Math.max(7, Math.min(93, proj.x));
      y = Math.max(12, Math.min(88, proj.y));
    } else if (typeof st.x === 'number' && typeof st.y === 'number') {
      x = st.x;
      y = st.y;
    }

    const { _tsMs, ...clean } = st;
    return {
      ...clean,
      id: clean.id || `stop_${idx + 1}`,
      milesFromPrev: miles,
      mode: clean.mode || mode,
      x: Number(x.toFixed(2)),
      y: Number(y.toFixed(2)),
    };
  });
}

/* ---------- Auto-Generator 1: EXIF GPS Photos -> Animated Trip ---------- */

export function buildTripFromExifPhotos(photos = [], opts = {}) {
  const clusterMiles = opts.clusterMiles ?? 15;
  const title = opts.title?.trim() || 'Photo Journey Replay';

  const normalized = (photos || [])
    .map((ph, idx) => {
      const dateStr = ph.exif?.rawDate || ph.exif?.dateTaken || '';
      const isoMatch = String(dateStr).match(/(\d{4})[:-](\d{2})[:-](\d{2})(?:[ T](\d{2}):(\d{2}))?/);
      const tsMs = isoMatch
        ? Date.UTC(
            parseInt(isoMatch[1], 10),
            parseInt(isoMatch[2], 10) - 1,
            parseInt(isoMatch[3], 10),
            parseInt(isoMatch[4] || '12', 10),
            parseInt(isoMatch[5] || '0', 10)
          )
        : null;
      const dateDisplay = isoMatch ? `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}` : (ph.exif?.dateTaken || `Stop ${idx + 1}`);
      return {
        fileName: ph.fileName || `photo-${idx + 1}.jpg`,
        previewUrl: ph.previewUrl || null,
        lat: typeof ph.exif?.lat === 'number' ? ph.exif.lat : null,
        lng: typeof ph.exif?.lng === 'number' ? ph.exif.lng : null,
        dateDisplay,
        tsMs,
      };
    })
    .filter(p => p.lat !== null && p.lng !== null);

  if (normalized.length === 0) return null;
  normalized.sort((a, b) => (a.tsMs ?? 0) - (b.tsMs ?? 0));

  // Spatio-temporal clustering: merge consecutive photos within `clusterMiles` & <= 36h
  const clusters = [];
  for (const ph of normalized) {
    const prev = clusters[clusters.length - 1];
    const dist = prev ? haversineMiles(prev.lat, prev.lng, ph.lat, ph.lng) : Infinity;
    const hoursDiff = prev && prev.lastTsMs && ph.tsMs ? Math.abs(ph.tsMs - prev.lastTsMs) / 3600000 : 0;
    if (prev && dist <= clusterMiles && hoursDiff <= 36) {
      prev.photos.push({ fileName: ph.fileName, previewUrl: ph.previewUrl, dateTaken: ph.dateDisplay });
      prev.lastTsMs = ph.tsMs ?? prev.lastTsMs;
      prev.endDate = ph.dateDisplay;
    } else {
      const placeLabel = nearestKnownPlace(ph.lat, ph.lng) || `${ph.lat.toFixed(3)}, ${ph.lng.toFixed(3)}`;
      clusters.push({
        lat: ph.lat,
        lng: ph.lng,
        title: placeLabel,
        date: ph.dateDisplay,
        endDate: ph.dateDisplay,
        _tsMs: ph.tsMs,
        lastTsMs: ph.tsMs,
        photos: [{ fileName: ph.fileName, previewUrl: ph.previewUrl, dateTaken: ph.dateDisplay }],
      });
    }
  }

  const rawStops = clusters.map((c, idx) => {
    const dateRange = c.endDate && c.endDate !== c.date ? `${c.date} – ${c.endDate}` : c.date;
    return {
      id: `exif_stop_${idx + 1}`,
      title: c.title,
      date: dateRange,
      lat: c.lat,
      lng: c.lng,
      _tsMs: c._tsMs,
      subtitle: `${c.photos.length} photo${c.photos.length === 1 ? '' : 's'} · ${c.lat.toFixed(2)}°, ${c.lng.toFixed(2)}°`,
      story: `Auto-clustered ${c.photos.length} geotagged photo${c.photos.length === 1 ? '' : 's'} captured in ${c.title} on ${dateRange}.`,
      highlight: `Coordinates: ${c.lat.toFixed(4)}, ${c.lng.toFixed(4)}`,
      photos: c.photos,
    };
  });

  const stops = finalizeGeoTripStops(rawStops);
  const totalMiles = stops.reduce((sum, s) => sum + (s.milesFromPrev || 0), 0);
  const bounds = computeGeoBounds(stops);

  return {
    id: `trip-exif-${Date.now()}`,
    title,
    subtitle: `${stops.length} geotagged stop${stops.length === 1 ? '' : 's'} · ~${totalMiles.toLocaleString()} miles · auto-generated from ${normalized.length} photos`,
    mapTheme: 'atlas',
    geoBounds: bounds,
    totalMiles,
    participants: opts.participantIds || [],
    stops,
    _generated: 'exif',
  };
}

/* ---------- Auto-Generator 2: .ICS Calendar File -> Animated Trip ---------- */

function parseIcsDate(raw) {
  const m = String(raw || '').match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return { display: '', tsMs: null };
  const y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
  const hh = parseInt(m[4] || '12', 10), mm = parseInt(m[5] || '0', 10);
  return {
    display: `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    tsMs: Date.UTC(y, mo - 1, d, hh, mm),
  };
}

export function buildTripFromIcsCalendar(icsText, opts = {}) {
  const unfolded = String(icsText || '').replace(/\r?\n[ \t]/g, '');
  const blocks = unfolded.split(/BEGIN:VEVENT/i).slice(1);
  const parsed = [];

  for (const blk of blocks) {
    const end = blk.split(/END:VEVENT/i)[0] || blk;
    const summary = (end.match(/^SUMMARY[^:]*:(.*)$/im)?.[1] || '').replace(/\\([,;\\])/g, '$1').trim();
    const location = (end.match(/^LOCATION[^:]*:(.*)$/im)?.[1] || '').replace(/\\([,;\\])/g, '$1').trim();
    const desc = (end.match(/^DESCRIPTION[^:]*:(.*)$/im)?.[1] || '').replace(/\\n/g, ' ').replace(/\\([,;\\])/g, '$1').trim();
    const dtRaw = (end.match(/^DTSTART[^:]*:(.*)$/im)?.[1] || '').trim();
    const dt = parseIcsDate(dtRaw);

    const geo = geocodePlace(location) || geocodePlace(summary);
    if (!geo || geo.fictional) continue;

    parsed.push({
      title: location || geo.label,
      eventTitle: summary || geo.label,
      date: dt.display || 'Calendar Event',
      _tsMs: dt.tsMs,
      lat: geo.lat,
      lng: geo.lng,
      subtitle: summary,
      story: desc || `${summary} in ${location || geo.label}.`,
      highlight: summary !== (location || geo.label) ? summary : '',
    });
  }

  if (parsed.length === 0) return null;
  parsed.sort((a, b) => (a._tsMs ?? 0) - (b._tsMs ?? 0));

  // Deduplicate consecutive identical locations
  const deduped = [];
  for (const item of parsed) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev.title.toLowerCase() === item.title.toLowerCase()) {
      if (item.subtitle && !prev.story.includes(item.subtitle)) {
        prev.story += ` Also: ${item.subtitle}.`;
      }
    } else {
      deduped.push(item);
    }
  }

  const stops = finalizeGeoTripStops(deduped);
  const totalMiles = stops.reduce((sum, s) => sum + (s.milesFromPrev || 0), 0);
  return {
    id: `trip-ics-${Date.now()}`,
    title: opts.title?.trim() || 'Calendar Travel Replay',
    subtitle: `${stops.length} stops · ~${totalMiles.toLocaleString()} miles · imported from Calendar`,
    mapTheme: 'atlas',
    geoBounds: computeGeoBounds(stops),
    totalMiles,
    participants: opts.participantIds || [],
    stops,
    _generated: 'calendar',
  };
}

/* ---------- Auto-Generator 3: Simple Itinerary Prompt -> Animated Trip ---------- */

export function buildTripFromItineraryText(text, opts = {}) {
  const raw = String(text || '').trim();
  if (!raw) return null;

  // Split by arrow (`->`, `→`), pipe (`|`), or newline
  const segments = raw
    .split(/\s*(?:->|→|\||\r?\n)+\s*/)
    .map(s => s.replace(/^\d+[.)]\s*/, '').trim())
    .filter(Boolean);

  const rawStops = [];
  for (const seg of segments) {
    // Support: "Moab, UT (Jun 12): Arches hike" or "Denver, CO -> Moab, UT"
    const [leftPart, ...noteParts] = seg.split(/:\s+/);
    const note = noteParts.join(': ').trim();
    const dateMatch = leftPart.match(/\(([^)]+)\)/);
    const date = dateMatch ? dateMatch[1].trim() : `Stop ${rawStops.length + 1}`;
    const placePart = leftPart.replace(/\([^)]*\)/g, '').trim();

    const geo = geocodePlace(placePart);
    if (!geo) continue;

    rawStops.push({
      id: `itin_${rawStops.length + 1}`,
      title: placePart || geo.label,
      date,
      lat: geo.lat,
      lng: geo.lng,
      x: geo.x,
      y: geo.y,
      fictional: geo.fictional,
      subtitle: geo.label !== placePart ? geo.label : '',
      story: note || `Traveled to ${placePart || geo.label}${dateMatch ? ` (${date})` : ''}.`,
      highlight: note || '',
    });
  }

  if (rawStops.length === 0) return null;
  const isFictional = rawStops.every(s => s.fictional);
  const stops = isFictional
    ? rawStops.map((s, idx) => ({
        ...s,
        mode: idx === 0 ? { id: 'home', label: 'Start', emoji: '🏡' } : { id: 'pony', label: 'Journey', emoji: '🐴' },
      }))
    : finalizeGeoTripStops(rawStops);

  const totalMiles = stops.reduce((sum, s) => sum + (s.milesFromPrev || 0), 0);
  const autoTitle = opts.title?.trim() || `${stops[0].title.split(',')[0]} → ${stops[stops.length - 1].title.split(',')[0]} Journey`;

  return {
    id: `trip-itin-${Date.now()}`,
    title: autoTitle,
    subtitle: isFictional
      ? `${stops.length} stops across Middle-earth`
      : `${stops.length} geocoded stops · ~${totalMiles.toLocaleString()} miles`,
    mapTheme: isFictional ? 'middle-earth' : 'atlas',
    geoBounds: isFictional ? null : computeGeoBounds(stops),
    totalMiles,
    participants: opts.participantIds || [],
    stops,
    _generated: 'itinerary',
  };
}

/* ---------- Auto-Generator 4: Family Event & Multi-Stop Trip Hometown Convergence ---------- */

/**
 * Computes grouped household hometown convergence arcs for an array of tagged `participantIds`
 * traveling to `destInput` (Stop 1 of any multi-stop trip, or a Family Event location).
 * Groups family members living in the same origin city onto a single shared flight/drive pin.
 */
export function computeConvergenceHomesForParticipants(tree, participantIds = [], destInput = null, opts = {}) {
  if (!tree || !destInput) {
    return { destGeo: null, homes: [], bounds: null, skippedLocalCount: 0 };
  }

  const maskLiving = Boolean(opts.maskLiving);
  const minMiles = typeof opts.minMiles === 'number' ? opts.minMiles : 15;
  let destGeo = null;

  if (typeof destInput === 'string') {
    destGeo = geocodePlace(destInput);
  } else if (typeof destInput === 'object') {
    if (opts.isMiddleEarth || destInput.fictional) {
      destGeo = geocodePlace(destInput.title || destInput.region || '')
        || (typeof destInput.x === 'number' && typeof destInput.y === 'number'
          ? { fictional: true, x: destInput.x, y: destInput.y, label: destInput.title || 'Stop 1' }
          : null);
    } else if (typeof destInput.lat === 'number' && typeof destInput.lng === 'number') {
      destGeo = { fictional: false, lat: destInput.lat, lng: destInput.lng, label: destInput.title || 'Stop 1' };
    } else {
      destGeo = geocodePlace(destInput.title || destInput.region || '');
    }
  }

  if (!destGeo) {
    return { destGeo: null, homes: [], bounds: null, skippedLocalCount: 0 };
  }

  const yearMatch = String(opts.tripDate || destInput?.date || '').match(/\b(1[5-9]\d{2}|20\d{2})\b/);
  const targetYear = typeof opts.tripYear === 'number'
    ? opts.tripYear
    : (yearMatch ? parseInt(yearMatch[1], 10) : null);

  const uniquePids = Array.from(new Set((Array.isArray(participantIds) ? participantIds : []).filter(Boolean)));
  const buckets = new Map();
  let skippedLocalCount = 0;

  for (const pid of uniquePids) {
    const p = tree.individuals?.get?.(pid);
    if (!p) continue;
    if (maskLiving && p.isLiving) continue;

    const resis = (p.events || []).filter(e => e.tag === 'RESI' && e.place);
    let chosenPlace = '';
    if (resis.length > 0) {
      if (targetYear) {
        const datedOnOrBefore = resis.filter(e => typeof e.date?.year === 'number' && e.date.year <= targetYear);
        if (datedOnOrBefore.length > 0) {
          datedOnOrBefore.sort((a, b) => (a.date?.year || 0) - (b.date?.year || 0));
          chosenPlace = datedOnOrBefore[datedOnOrBefore.length - 1].place;
        }
      }
      if (!chosenPlace) chosenPlace = resis[resis.length - 1].place;
    }
    if (!chosenPlace) chosenPlace = p.birth?.place || '';
    if (!chosenPlace) continue;

    const g = geocodePlace(chosenPlace);
    if (!g || Boolean(g.fictional) !== Boolean(destGeo.fictional)) continue;

    let miles = 0;
    if (!g.fictional && !destGeo.fictional) {
      miles = Math.round(haversineMiles(g.lat, g.lng, destGeo.lat, destGeo.lng));
      if (miles < minMiles) {
        skippedLocalCount++;
        continue;
      }
    } else {
      const distPct = Math.hypot((g.x ?? 50) - (destGeo.x ?? 50), (g.y ?? 50) - (destGeo.y ?? 50));
      if (distPct < 2.2) {
        skippedLocalCount++;
        continue;
      }
      miles = Math.max(25, Math.round(distPct * 18));
    }

    const key = g.fictional
      ? `${Math.round(g.x)},${Math.round(g.y)}`
      : `${g.lat.toFixed(1)},${g.lng.toFixed(1)}`;
    const fullName = displayName(p, maskLiving);
    const shortName = String(p.preferredName || p.given || fullName).trim().split(/\s+/)[0] || fullName;

    if (!buckets.has(key)) {
      buckets.set(key, {
        geo: g,
        rawPlace: chosenPlace,
        miles,
        travelers: [],
      });
    }
    buckets.get(key).travelers.push({ id: p.id, fullName, shortName });
  }

  const rawHomes = [];
  for (const bucket of buckets.values()) {
    const { geo: g, rawPlace, miles, travelers } = bucket;
    const cityShort = ((g.label || rawPlace || 'Home').split(',')[0] || 'Home').trim();
    const whoLabel = travelers.length === 1
      ? travelers[0].fullName
      : travelers.length === 2
        ? `${travelers[0].shortName} & ${travelers[1].shortName}`
        : `${travelers[0].shortName}, ${travelers[1].shortName} +${travelers.length - 2}`;
    const mode = g.fictional
      ? { id: 'pony', label: 'By Pony', emoji: '🐴' }
      : inferTransportMode(miles);

    rawHomes.push({
      personId: travelers[0].id,
      travelerIds: travelers.map(t => t.id),
      from: g.label || rawPlace,
      name: `${whoLabel} (${cityShort})`,
      lat: g.lat,
      lng: g.lng,
      x: g.x,
      y: g.y,
      miles,
      mode,
      emoji: mode.emoji,
    });
  }

  const extraPts = Array.isArray(opts.includeAllPointsForBounds)
    ? opts.includeAllPointsForBounds.filter(pt => typeof pt?.lat === 'number' && typeof pt?.lng === 'number')
    : [];
  const allPts = destGeo.fictional ? [] : [destGeo, ...extraPts, ...rawHomes];
  const bounds = destGeo.fictional ? null : computeGeoBounds(allPts);

  const projectPt = (pt) => {
    if (destGeo.fictional) return { x: pt.x ?? 50, y: pt.y ?? 50 };
    const p = projectLatLng(pt.lat, pt.lng, 100, 100, bounds, 10);
    return { x: Number(Math.max(8, Math.min(92, p.x)).toFixed(2)), y: Number(Math.max(12, Math.min(88, p.y)).toFixed(2)) };
  };

  const homes = rawHomes.map(h => ({ ...h, ...projectPt(h) }));
  return { destGeo, homes, bounds, skippedLocalCount, projectPt };
}

/**
 * Synchronizes `trip.convergenceHomes` on any multi-stop or single-stop trip from `trip.participants`
 * using each tagged family member's recorded residence / hometown in `tree`.
 * Preserves hand-curated `convergenceHomes` unless `force: true` or `trip._autoConvergence` is set.
 */
export function syncTripConvergenceFromParticipants(tree, trip, { maskLiving = false, force = false } = {}) {
  if (!tree || !trip || !Array.isArray(trip.stops) || trip.stops.length === 0) {
    return { updated: false, homes: [], skippedLocalCount: 0 };
  }
  if (trip.kind === 'life_journey' && !force) {
    return { updated: false, homes: trip.convergenceHomes || [], skippedLocalCount: 0 };
  }
  const hasExistingManual = Array.isArray(trip.convergenceHomes) && trip.convergenceHomes.length > 0 && !trip._autoConvergence;
  if (hasExistingManual && !force) {
    return { updated: false, homes: trip.convergenceHomes, skippedLocalCount: 0 };
  }

  const firstStop = trip.stops[0];
  const res = computeConvergenceHomesForParticipants(tree, trip.participants || [], firstStop, {
    maskLiving,
    isMiddleEarth: trip.mapTheme === 'middle-earth',
    tripDate: firstStop?.date || trip.date || trip.subtitle || trip.title || '',
    includeAllPointsForBounds: trip.stops,
  });

  trip.convergenceHomes = res.homes;
  trip._autoConvergence = res.homes.length > 0;
  return {
    updated: true,
    homes: res.homes,
    skippedLocalCount: res.skippedLocalCount,
    destGeo: res.destGeo,
  };
}

export function buildConvergenceHomesFromEvent(tree, eventObj) {
  if (!tree || !eventObj) return null;
  const guestIds = eventObj.guestIds || [];
  const res = computeConvergenceHomesForParticipants(tree, guestIds, eventObj.location || '', {
    tripDate: eventObj.date || '',
    minMiles: 10,
  });
  if (!res.destGeo) return null;

  const { destGeo, homes: projectedHomes, bounds, projectPt } = res;
  const destXY = projectPt(destGeo);

  return {
    id: `event-conv-${eventObj.id || Date.now()}`,
    title: `${eventObj.title} — Family Convergence`,
    subtitle: `${projectedHomes.length} origin cities converging on ${eventObj.location || destGeo.label}`,
    mapTheme: destGeo.fictional ? 'middle-earth' : 'atlas',
    geoBounds: bounds,
    convergenceHomes: projectedHomes,
    _autoConvergence: true,
    participants: guestIds,
    stops: [
      {
        id: 'event_dest',
        title: eventObj.location || destGeo.label,
        date: eventObj.date || 'Gathering',
        lat: destGeo.lat,
        lng: destGeo.lng,
        x: destXY.x,
        y: destXY.y,
        mode: { id: 'home', label: 'Reunion', emoji: '🎉' },
        story: eventObj.description || `Family members traveling from ${projectedHomes.length} hometowns to gather in ${eventObj.location || destGeo.label}.`,
        highlight: `${guestIds.length} invited guests`,
      },
    ],
    _generated: 'convergence',
  };
}

/* ---------- Auto-Generator 5: Travel Email Confirmations -> Animated Trip ---------- */

const AIRPORT_TO_CITY = {
  DEN: 'Denver, CO', ORD: 'Chicago, IL', MDW: 'Chicago, IL', MCO: 'Orlando, FL',
  TPA: 'Tampa, FL', MIA: 'Miami, FL', FLL: 'Fort Lauderdale, FL', PHX: 'Phoenix, AZ',
  SAN: 'San Diego, CA', LAX: 'Los Angeles, CA', SFO: 'San Francisco, CA', OAK: 'Oakland, CA',
  SJC: 'San Jose, CA', SMF: 'Sacramento, CA', SEA: 'Seattle, WA', PDX: 'Portland, OR',
  LAS: 'Las Vegas, NV', SLC: 'Salt Lake City, UT', BNA: 'Nashville, TN', ATL: 'Atlanta, GA',
  JFK: 'New York, NY', LGA: 'New York, NY', EWR: 'Newark, NJ', BOS: 'Boston, MA',
  DCA: 'Washington, DC', IAD: 'Washington, DC', PHL: 'Philadelphia, PA', DFW: 'Dallas, TX',
  IAH: 'Houston, TX', AUS: 'Austin, TX', MSP: 'Minneapolis, MN', DTW: 'Detroit, MI',
  IND: 'Indianapolis, IN', CLT: 'Charlotte, NC', RDU: 'Raleigh, NC', HNL: 'Honolulu, HI',
  GDL: 'Guadalajara, Mexico', MEX: 'Mexico City, Mexico', CUN: 'Cancun, Mexico',
  YYZ: 'Toronto, Canada', YVR: 'Vancouver, Canada', YUL: 'Montreal, Canada',
  LHR: 'London, England', LGW: 'London, England', DUB: 'Dublin, Ireland', SNN: 'Shannon, Ireland',
  CDG: 'Paris, France', FCO: 'Rome, Italy', MXP: 'Milan, Italy', VCE: 'Venice, Italy',
  AMS: 'Amsterdam, Netherlands', FRA: 'Frankfurt, Germany', MUC: 'Munich, Germany',
  ZRH: 'Zurich, Switzerland', MAD: 'Madrid, Spain', BCN: 'Barcelona, Spain',
  LIS: 'Lisbon, Portugal', ATH: 'Athens, Greece', KEF: 'Reykjavik, Iceland',
  NRT: 'Tokyo, Japan', HND: 'Tokyo, Japan', SYD: 'Sydney, Australia', AKL: 'Auckland, New Zealand',
};

/**
 * Parses pasted flight/hotel/train/rental confirmation emails into a geocoded custom trip
 * with accurate transport modes (✈️ Flight, 🚂 Train, 🚗 Road Trip, 🏨 Stay).
 */
export function buildTripFromEmailText(rawText, opts = {}) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const rawStops = [];
  const pushStop = (placeLabel, dateStr, modeObj, story, highlight = '') => {
    const geo = geocodePlace(placeLabel);
    if (!geo || geo.fictional) return;
    const prev = rawStops[rawStops.length - 1];
    if (prev && prev.geoLabel === geo.label && prev.date === (dateStr || prev.date)) return;
    rawStops.push({
      id: `mail_${rawStops.length + 1}`,
      title: geo.label,
      geoLabel: geo.label,
      date: dateStr || `Leg ${rawStops.length + 1}`,
      lat: geo.lat,
      lng: geo.lng,
      modeOverride: modeObj,
      story,
      highlight,
    });
  };

  const dateRe = /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})\b/i;
  let currentDate = '';

  for (const line of lines) {
    const dm = line.match(dateRe);
    if (dm) currentDate = dm[1];

    // 1. Flight airport code legs: "DEN -> MCO", "DEN to ORD", "Flight UA 412 DEN - FCO"
    const legMatch = line.match(/\b([A-Z]{3})\s*(?:->|→|to|–|-)\s*([A-Z]{3})\b/);
    if (legMatch && AIRPORT_TO_CITY[legMatch[1]] && AIRPORT_TO_CITY[legMatch[2]]) {
      const fromCity = AIRPORT_TO_CITY[legMatch[1]];
      const toCity = AIRPORT_TO_CITY[legMatch[2]];
      if (rawStops.length === 0) {
        pushStop(fromCity, currentDate, { id: 'home', label: 'Departure', emoji: '🛫' }, `Departed ${fromCity} (${legMatch[1]}).`, line.slice(0, 120));
      }
      pushStop(toCity, currentDate, { id: 'flight', label: 'Flight', emoji: '✈️' }, `Flew ${legMatch[1]} → ${legMatch[2]} to ${toCity}.`, line.slice(0, 120));
      continue;
    }

    // 2. Train / Rail / Amtrak / Eurostar lines
    if (/\b(train|amtrak|rail|eurostar|shinkansen|tgv)\b/i.test(line)) {
      const geo = geocodePlace(line);
      if (geo && !geo.fictional) {
        pushStop(geo.label, currentDate, { id: 'train', label: 'Train', emoji: '🚂' }, line.slice(0, 200), 'Rail Confirmation');
        continue;
      }
    }

    // 3. Hotel / Airbnb / Check-in lines
    if (/\b(hotel|resort|inn|marriott|hilton|hyatt|airbnb|vrbo|check-?in|stay|lodge|suites?)\b/i.test(line)) {
      const geo = geocodePlace(line);
      if (geo && !geo.fictional) {
        pushStop(geo.label, currentDate, { id: 'stay', label: 'Stay', emoji: '🏨' }, line.slice(0, 200), 'Lodging Confirmation');
        continue;
      }
    }

    // 4. Rental car / Drive lines or standalone city lines with dates
    if (/\b(rental|avis|hertz|national|enterprise|drive|road\s*trip|ferry|cruise)\b/i.test(line) || dm) {
      const geo = geocodePlace(line);
      if (geo && !geo.fictional) {
        const isBoat = /\b(ferry|cruise|sail|boat)\b/i.test(line);
        const modeObj = isBoat
          ? { id: 'boat', label: 'Ferry / Cruise', emoji: '⛵' }
          : { id: 'drive', label: 'Road Trip', emoji: '🚗' };
        pushStop(geo.label, currentDate, modeObj, line.slice(0, 200), '');
      }
    }
  }

  if (rawStops.length === 0) return null;
  const stops = finalizeGeoTripStops(rawStops).map((s, idx) => ({
    ...s,
    mode: rawStops[idx]?.modeOverride || s.mode,
  }));
  const totalMiles = stops.reduce((sum, s) => sum + (s.milesFromPrev || 0), 0);
  const autoTitle = opts.title?.trim() || `${stops[0].title.split(',')[0]} → ${stops[stops.length - 1].title.split(',')[0]} Trip`;

  return {
    id: `trip-email-${Date.now()}`,
    kind: 'trip',
    showTransport: true,
    title: autoTitle,
    subtitle: `${stops.length} stops · ~${totalMiles.toLocaleString()} miles · parsed from travel confirmations`,
    mapTheme: 'atlas',
    geoBounds: computeGeoBounds(stops),
    totalMiles,
    participants: opts.participantIds || [],
    stops,
    _generated: 'email',
  };
}

/* ---------- Auto-Generator 6: Google Maps URL or Timeline JSON -> Animated Trip ---------- */

/**
 * Accepts EITHER:
 *  - A Google Maps Directions URL (`https://www.google.com/maps/dir/Denver,+CO/Moab,+UT/...`), OR
 *  - A Google Takeout / Google Maps Timeline JSON (`timelineObjects` with `placeVisit`/`activitySegment` or `semanticSegments`)
 * and builds a playable 3D trip with exact coordinates & transport modes.
 */
export function buildTripFromGoogleMapsInput(input, opts = {}) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  const rawStops = [];

  // Branch 1: Google Maps Directions URL (/maps/dir/stop1/stop2/...)
  if (/google\.com\/maps\/dir\//i.test(raw)) {
    const afterDir = raw.split(/\/maps\/dir\//i)[1] || '';
    const pathOnly = afterDir.split(/[?#]/)[0];
    const parts = pathOnly
      .split('/')
      .map(seg => decodeURIComponent(seg.replace(/\+/g, ' ')).trim())
      .filter(seg => seg && !seg.startsWith('@') && !seg.startsWith('data='));

    for (const part of parts) {
      const geo = geocodePlace(part);
      if (!geo || geo.fictional) continue;
      rawStops.push({
        id: `gmaps_${rawStops.length + 1}`,
        title: part,
        date: `Stop ${rawStops.length + 1}`,
        lat: geo.lat,
        lng: geo.lng,
        story: `Route stop from Google Maps: ${part}.`,
        highlight: 'Google Maps Route',
      });
    }
  } else if (raw.startsWith('{') || raw.startsWith('[')) {
    // Branch 2: Google Maps Timeline / Takeout JSON
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }

    const objs = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed.timelineObjects)
          ? parsed.timelineObjects
          : (Array.isArray(parsed.semanticSegments) ? parsed.semanticSegments : []));

    const parseE7 = (v) => (typeof v === 'number' ? (Math.abs(v) > 180 ? v / 1e7 : v) : null);
    const parseLatLngStr = (s) => {
      const m = String(s || '').match(/(-?\d+(?:\.\d+)?)°?,\s*(-?\d+(?:\.\d+)?)°?/);
      return m ? { lat: parseFloat(m[1]), lng: parseFloat(m[2]) } : null;
    };

    for (const item of objs) {
      if (item.placeVisit?.location) {
        const loc = item.placeVisit.location;
        const lat = parseE7(loc.latitudeE7);
        const lng = parseE7(loc.longitudeE7);
        if (lat == null || lng == null) continue;
        const ts = item.placeVisit.duration?.startTimestamp || '';
        const dateStr = ts ? ts.slice(0, 10) : `Stop ${rawStops.length + 1}`;
        const label = loc.name || loc.address || `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
        rawStops.push({
          id: `gm_${rawStops.length + 1}`,
          title: label,
          date: dateStr,
          lat,
          lng,
          story: loc.address ? `Visited ${loc.name || 'stop'} (${loc.address}).` : `Visited ${label}.`,
          highlight: loc.name || '',
        });
      } else if (item.visit?.topCandidate?.placeLocation?.latLng) {
        const ll = parseLatLngStr(item.visit.topCandidate.placeLocation.latLng);
        if (!ll) continue;
        const dateStr = (item.startTime || '').slice(0, 10) || `Stop ${rawStops.length + 1}`;
        const label = item.visit.topCandidate.name
          || nearestKnownPlace(ll.lat, ll.lng)
          || item.visit.topCandidate.semanticType
          || `${ll.lat.toFixed(2)}, ${ll.lng.toFixed(2)}`;
        rawStops.push({
          id: `gm_${rawStops.length + 1}`,
          title: label,
          date: dateStr,
          lat: ll.lat,
          lng: ll.lng,
          story: `Timeline stop recorded on ${dateStr}.`,
          highlight: '',
        });
      } else if (item.activitySegment?.endLocation) {
        const loc = item.activitySegment.endLocation;
        const lat = parseE7(loc.latitudeE7);
        const lng = parseE7(loc.longitudeE7);
        if (lat == null || lng == null) continue;
        const act = String(item.activitySegment.activityType || '').toUpperCase();
        const modeOverride = act.includes('FLY') ? { id: 'flight', label: 'Flight', emoji: '✈️' }
          : act.includes('TRAIN') || act.includes('RAIL') ? { id: 'train', label: 'Train', emoji: '🚂' }
            : act.includes('WALK') || act.includes('HIK') ? { id: 'walk', label: 'Walk / Hike', emoji: '🥾' }
              : act.includes('FERRY') || act.includes('BOAT') ? { id: 'boat', label: 'Boat / Ferry', emoji: '⛵' }
                : { id: 'drive', label: 'Drive', emoji: '🚗' };
        const dateStr = (item.activitySegment.duration?.startTimestamp || '').slice(0, 10) || `Leg ${rawStops.length + 1}`;
        rawStops.push({
          id: `gm_${rawStops.length + 1}`,
          title: loc.name || loc.address || `${lat.toFixed(2)}, ${lng.toFixed(2)}`,
          date: dateStr,
          lat,
          lng,
          modeOverride,
          story: `Traveled via ${modeOverride.label.toLowerCase()} on ${dateStr}.`,
          highlight: modeOverride.label,
        });
      }
    }
  } else {
    return null;
  }

  // Cluster stops within 2 miles to avoid noisy adjacent pins from Timeline exports
  const compact = [];
  for (const st of rawStops) {
    const prev = compact[compact.length - 1];
    if (prev && haversineMiles(prev.lat, prev.lng, st.lat, st.lng) < 2) {
      if (st.modeOverride) prev.modeOverride = st.modeOverride;
      continue;
    }
    compact.push(st);
  }

  if (compact.length === 0) return null;
  const stops = finalizeGeoTripStops(compact).map((s, idx) => ({
    ...s,
    mode: compact[idx]?.modeOverride || s.mode,
  }));
  const totalMiles = stops.reduce((sum, s) => sum + (s.milesFromPrev || 0), 0);
  const autoTitle = opts.title?.trim() || `${stops[0].title.split(',')[0]} → ${stops[stops.length - 1].title.split(',')[0]} Map Trip`;

  return {
    id: `trip-gmaps-${Date.now()}`,
    kind: 'trip',
    showTransport: true,
    title: autoTitle,
    subtitle: `${stops.length} stops · ~${totalMiles.toLocaleString()} miles · imported from Google Maps`,
    mapTheme: 'atlas',
    geoBounds: computeGeoBounds(stops),
    totalMiles,
    participants: opts.participantIds || [],
    stops,
    _generated: 'google_maps',
  };
}

