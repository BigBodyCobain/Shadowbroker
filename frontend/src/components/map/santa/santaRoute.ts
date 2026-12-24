/**
 * Santa's Christmas Eve flight, worked out from the clock alone.
 *
 * Nothing is fetched. He reaches each city in the hour after midnight there, starting where
 * Christmas begins (Kiribati) and ending where it begins last (Niue and American Samoa), so the
 * same list gives a correct trip for any year. Every inhabited country and territory is on it,
 * and the map names countries only, so nobody sees their town or country left out.
 */

import { greatCircleLine } from '@/utils/greatCircleLine';
import type { SantaSeason } from './santaCalendar';

/** city, ISO country code, latitude, longitude, time zone, share of the presents */
type City = [string, string, number, number, string, number];

export const SANTA_CITIES: City[] = [
  ['Kiritimati', 'KI', 1.87, -157.43, 'Pacific/Kiritimati', 1],
  ['Apia', 'WS', -13.83, -171.76, 'Pacific/Apia', 1],
  ["Nuku'alofa", 'TO', -21.14, -175.2, 'Pacific/Tongatapu', 1],
  ['Auckland', 'NZ', -36.85, 174.76, 'Pacific/Auckland', 2],
  ['Wellington', 'NZ', -41.29, 174.78, 'Pacific/Auckland', 1],
  ['Christchurch', 'NZ', -43.53, 172.63, 'Pacific/Auckland', 1],
  ['Suva', 'FJ', -18.14, 178.44, 'Pacific/Fiji', 1],
  ['Majuro', 'MH', 7.1, 171.38, 'Pacific/Majuro', 1],
  ['Petropavlovsk-Kamchatsky', 'RU', 53.04, 158.65, 'Asia/Kamchatka', 1],
  ['Port Vila', 'VU', -17.73, 168.32, 'Pacific/Efate', 1],
  ['Honiara', 'SB', -9.43, 159.95, 'Pacific/Guadalcanal', 1],
  ['Sydney', 'AU', -33.87, 151.21, 'Australia/Sydney', 6],
  ['Hobart', 'AU', -42.88, 147.33, 'Australia/Hobart', 1],
  ['Melbourne', 'AU', -37.81, 144.96, 'Australia/Melbourne', 6],
  ['Adelaide', 'AU', -34.93, 138.6, 'Australia/Adelaide', 2],
  ['Brisbane', 'AU', -27.47, 153.03, 'Australia/Brisbane', 3],
  ['Port Moresby', 'PG', -9.44, 147.18, 'Pacific/Port_Moresby', 4],
  ['Hagåtña', 'GU', 13.48, 144.75, 'Pacific/Guam', 1],
  ['Vladivostok', 'RU', 43.12, 131.89, 'Asia/Vladivostok', 2],
  ['Darwin', 'AU', -12.46, 130.84, 'Australia/Darwin', 1],
  ['Sapporo', 'JP', 43.06, 141.35, 'Asia/Tokyo', 5],
  ['Tokyo', 'JP', 35.69, 139.69, 'Asia/Tokyo', 38],
  ['Osaka', 'JP', 34.69, 135.5, 'Asia/Tokyo', 20],
  ['Busan', 'KR', 35.18, 129.08, 'Asia/Seoul', 8],
  ['Seoul', 'KR', 37.57, 126.98, 'Asia/Seoul', 26],
  ['Pyongyang', 'KP', 39.03, 125.75, 'Asia/Pyongyang', 12],
  ['Yakutsk', 'RU', 62.03, 129.73, 'Asia/Yakutsk', 1],
  ['Beijing', 'CN', 39.9, 116.41, 'Asia/Shanghai', 60],
  ['Shanghai', 'CN', 31.23, 121.47, 'Asia/Shanghai', 60],
  ['Taipei', 'TW', 25.03, 121.57, 'Asia/Taipei', 20],
  ['Hong Kong', 'HK', 22.28, 114.16, 'Asia/Hong_Kong', 40],
  ['Chengdu', 'CN', 30.67, 104.07, 'Asia/Shanghai', 40],
  ['Ulaanbaatar', 'MN', 47.91, 106.88, 'Asia/Ulaanbaatar', 3],
  ['Manila', 'PH', 14.6, 120.98, 'Asia/Manila', 50],
  ['Kuala Lumpur', 'MY', 3.14, 101.69, 'Asia/Kuala_Lumpur', 22],
  ['Singapore', 'SG', 1.35, 103.82, 'Asia/Singapore', 6],
  ['Bali', 'ID', -8.65, 115.22, 'Asia/Makassar', 8],
  ['Perth', 'AU', -31.95, 115.86, 'Australia/Perth', 2],
  ['Jakarta', 'ID', -6.21, 106.85, 'Asia/Jakarta', 70],
  ['Ho Chi Minh City', 'VN', 10.82, 106.63, 'Asia/Ho_Chi_Minh', 35],
  ['Hanoi', 'VN', 21.03, 105.85, 'Asia/Ho_Chi_Minh', 30],
  ['Phnom Penh', 'KH', 11.56, 104.92, 'Asia/Phnom_Penh', 8],
  ['Vientiane', 'LA', 17.97, 102.6, 'Asia/Vientiane', 4],
  ['Bangkok', 'TH', 13.75, 100.5, 'Asia/Bangkok', 35],
  ['Novosibirsk', 'RU', 55.04, 82.93, 'Asia/Novosibirsk', 6],
  ['Yangon', 'MM', 16.81, 96.16, 'Asia/Yangon', 27],
  ['Dhaka', 'BD', 23.81, 90.41, 'Asia/Dhaka', 80],
  ['Thimphu', 'BT', 27.47, 89.64, 'Asia/Thimphu', 1],
  ['Bishkek', 'KG', 42.87, 74.59, 'Asia/Bishkek', 3],
  ['Kathmandu', 'NP', 27.72, 85.32, 'Asia/Kathmandu', 15],
  ['Kolkata', 'IN', 22.57, 88.36, 'Asia/Kolkata', 60],
  ['Delhi', 'IN', 28.65, 77.23, 'Asia/Kolkata', 80],
  ['Mumbai', 'IN', 19.07, 72.88, 'Asia/Kolkata', 80],
  ['Bengaluru', 'IN', 12.97, 77.59, 'Asia/Kolkata', 60],
  ['Colombo', 'LK', 6.93, 79.85, 'Asia/Colombo', 11],
  ['Malé', 'MV', 4.18, 73.51, 'Indian/Maldives', 1],
  ['Karachi', 'PK', 24.86, 67.01, 'Asia/Karachi', 60],
  ['Islamabad', 'PK', 33.72, 73.04, 'Asia/Karachi', 40],
  ['Astana', 'KZ', 51.18, 71.45, 'Asia/Almaty', 8],
  ['Tashkent', 'UZ', 41.26, 69.22, 'Asia/Tashkent', 16],
  ['Yekaterinburg', 'RU', 56.85, 60.61, 'Asia/Yekaterinburg', 6],
  ['Kabul', 'AF', 34.53, 69.17, 'Asia/Kabul', 18],
  ['Dubai', 'AE', 25.07, 55.17, 'Asia/Dubai', 8],
  ['Muscat', 'OM', 23.58, 58.41, 'Asia/Muscat', 3],
  ['Baku', 'AZ', 40.38, 49.89, 'Asia/Baku', 6],
  ['Tbilisi', 'GE', 41.69, 44.83, 'Asia/Tbilisi', 3],
  ['Yerevan', 'AM', 40.18, 44.51, 'Asia/Yerevan', 2],
  ['Port Louis', 'MU', -20.16, 57.5, 'Indian/Mauritius', 1],
  ['Tehran', 'IR', 35.69, 51.42, 'Asia/Tehran', 40],
  ['Moscow', 'RU', 55.75, 37.62, 'Europe/Moscow', 40],
  ['Saint Petersburg', 'RU', 59.94, 30.31, 'Europe/Moscow', 12],
  ['Istanbul', 'TR', 41.01, 28.95, 'Europe/Istanbul', 35],
  ['Baghdad', 'IQ', 33.34, 44.4, 'Asia/Baghdad', 20],
  ['Damascus', 'SY', 33.51, 36.29, 'Asia/Damascus', 10],
  ['Riyadh', 'SA', 24.69, 46.72, 'Asia/Riyadh', 18],
  ['Kuwait City', 'KW', 29.37, 47.98, 'Asia/Kuwait', 3],
  ['Doha', 'QA', 25.29, 51.53, 'Asia/Qatar', 2],
  ["Sana'a", 'YE', 15.35, 44.21, 'Asia/Aden', 14],
  ['Addis Ababa', 'ET', 9.02, 38.75, 'Africa/Addis_Ababa', 50],
  ['Mogadishu', 'SO', 2.04, 45.34, 'Africa/Mogadishu', 8],
  ['Nairobi', 'KE', -1.28, 36.82, 'Africa/Nairobi', 25],
  ['Kampala', 'UG', 0.32, 32.58, 'Africa/Kampala', 20],
  ['Dar es Salaam', 'TZ', -6.82, 39.27, 'Africa/Dar_es_Salaam', 28],
  ['Antananarivo', 'MG', -18.91, 47.54, 'Indian/Antananarivo', 13],
  ['Helsinki', 'FI', 60.17, 24.94, 'Europe/Helsinki', 3],
  ['Tallinn', 'EE', 59.44, 24.75, 'Europe/Tallinn', 1],
  ['Riga', 'LV', 56.95, 24.11, 'Europe/Riga', 1],
  ['Vilnius', 'LT', 54.69, 25.28, 'Europe/Vilnius', 2],
  ['Kyiv', 'UA', 50.45, 30.52, 'Europe/Kyiv', 20],
  ['Bucharest', 'RO', 44.43, 26.11, 'Europe/Bucharest', 10],
  ['Sofia', 'BG', 42.7, 23.32, 'Europe/Sofia', 4],
  ['Athens', 'GR', 37.98, 23.73, 'Europe/Athens', 6],
  ['Beirut', 'LB', 33.89, 35.5, 'Asia/Beirut', 3],
  ['Bethlehem', 'PS', 31.7, 35.2, 'Asia/Hebron', 3],
  ['Tel Aviv', 'IL', 32.08, 34.78, 'Asia/Jerusalem', 5],
  ['Amman', 'JO', 31.96, 35.95, 'Asia/Amman', 5],
  ['Cairo', 'EG', 30.06, 31.25, 'Africa/Cairo', 50],
  ['Khartoum', 'SD', 15.55, 32.53, 'Africa/Khartoum', 20],
  ['Kigali', 'RW', -1.95, 30.06, 'Africa/Kigali', 6],
  ['Lusaka', 'ZM', -15.41, 28.29, 'Africa/Lusaka', 9],
  ['Harare', 'ZW', -17.83, 31.05, 'Africa/Harare', 7],
  ['Maputo', 'MZ', -25.97, 32.58, 'Africa/Maputo', 14],
  ['Johannesburg', 'ZA', -26.2, 28.04, 'Africa/Johannesburg', 22],
  ['Cape Town', 'ZA', -33.93, 18.42, 'Africa/Johannesburg', 8],
  ['Windhoek', 'NA', -22.56, 17.08, 'Africa/Windhoek', 1],
  ['Rovaniemi', 'FI', 66.5, 25.72, 'Europe/Helsinki', 1],
  ['Stockholm', 'SE', 59.33, 18.07, 'Europe/Stockholm', 5],
  ['Oslo', 'NO', 59.91, 10.75, 'Europe/Oslo', 3],
  ['Copenhagen', 'DK', 55.68, 12.57, 'Europe/Copenhagen', 3],
  ['Berlin', 'DE', 52.52, 13.41, 'Europe/Berlin', 25],
  ['Warsaw', 'PL', 52.23, 21.01, 'Europe/Warsaw', 18],
  ['Prague', 'CZ', 50.09, 14.42, 'Europe/Prague', 5],
  ['Vienna', 'AT', 48.21, 16.37, 'Europe/Vienna', 5],
  ['Budapest', 'HU', 47.5, 19.04, 'Europe/Budapest', 5],
  ['Belgrade', 'RS', 44.8, 20.47, 'Europe/Belgrade', 4],
  ['Munich', 'DE', 48.14, 11.58, 'Europe/Berlin', 15],
  ['Zurich', 'CH', 47.37, 8.55, 'Europe/Zurich', 4],
  ['Rome', 'IT', 41.89, 12.51, 'Europe/Rome', 28],
  ['Paris', 'FR', 48.85, 2.35, 'Europe/Paris', 32],
  ['Brussels', 'BE', 50.85, 4.35, 'Europe/Brussels', 6],
  ['Amsterdam', 'NL', 52.37, 4.89, 'Europe/Amsterdam', 9],
  ['Barcelona', 'ES', 41.39, 2.16, 'Europe/Madrid', 8],
  ['Madrid', 'ES', 40.42, -3.7, 'Europe/Madrid', 16],
  ['Tunis', 'TN', 36.82, 10.17, 'Africa/Tunis', 6],
  ['Algiers', 'DZ', 36.73, 3.09, 'Africa/Algiers', 20],
  ['Lagos', 'NG', 6.45, 3.39, 'Africa/Lagos', 80],
  ['Yaoundé', 'CM', 3.87, 11.52, 'Africa/Douala', 13],
  ['Kinshasa', 'CD', -4.33, 15.31, 'Africa/Kinshasa', 45],
  ['Luanda', 'AO', -8.84, 13.23, 'Africa/Luanda', 17],
  ['London', 'GB', 51.51, -0.13, 'Europe/London', 28],
  ['Edinburgh', 'GB', 55.95, -3.2, 'Europe/London', 5],
  ['Dublin', 'IE', 53.33, -6.25, 'Europe/Dublin', 4],
  ['Lisbon', 'PT', 38.72, -9.13, 'Europe/Lisbon', 5],
  ['Reykjavík', 'IS', 64.14, -21.9, 'Atlantic/Reykjavik', 1],
  ['Accra', 'GH', 5.56, -0.2, 'Africa/Accra', 16],
  ['Abidjan', 'CI', 5.35, -4.0, 'Africa/Abidjan', 14],
  ['Bamako', 'ML', 12.61, -7.98, 'Africa/Bamako', 11],
  ['Dakar', 'SN', 14.69, -17.44, 'Africa/Dakar', 9],
  ['Praia', 'CV', 14.93, -23.51, 'Atlantic/Cape_Verde', 1],
  ['Ponta Delgada', 'PT', 37.74, -25.67, 'Atlantic/Azores', 1],
  ['Nuuk', 'GL', 64.18, -51.72, 'America/Nuuk', 1],
  ['Rio de Janeiro', 'BR', -22.91, -43.18, 'America/Sao_Paulo', 25],
  ['São Paulo', 'BR', -23.55, -46.64, 'America/Sao_Paulo', 45],
  ['Brasília', 'BR', -15.78, -47.93, 'America/Sao_Paulo', 20],
  ['Recife', 'BR', -8.05, -34.88, 'America/Recife', 20],
  ['Buenos Aires', 'AR', -34.61, -58.38, 'America/Argentina/Buenos_Aires', 25],
  ['Montevideo', 'UY', -34.9, -56.19, 'America/Montevideo', 3],
  ['Santiago', 'CL', -33.46, -70.65, 'America/Santiago', 12],
  ['Stanley', 'FK', -51.7, -57.85, 'Atlantic/Stanley', 1],
  ["St. John's", 'CA', 47.56, -52.71, 'America/St_Johns', 1],
  ['Halifax', 'CA', 44.65, -63.57, 'America/Halifax', 2],
  ['San Juan', 'PR', 18.47, -66.11, 'America/Puerto_Rico', 2],
  ['Santo Domingo', 'DO', 18.47, -69.89, 'America/Santo_Domingo', 6],
  ['Caracas', 'VE', 10.49, -66.88, 'America/Caracas', 14],
  ['Manaus', 'BR', -3.1, -60.02, 'America/Manaus', 5],
  ['La Paz', 'BO', -16.5, -68.15, 'America/La_Paz', 6],
  ['New York', 'US', 40.71, -74.01, 'America/New_York', 35],
  ['Boston', 'US', 42.36, -71.06, 'America/New_York', 10],
  ['Montréal', 'CA', 45.51, -73.59, 'America/Toronto', 6],
  ['Toronto', 'CA', 43.7, -79.42, 'America/Toronto', 10],
  ['Detroit', 'US', 42.33, -83.05, 'America/Detroit', 12],
  ['Washington', 'US', 38.9, -77.04, 'America/New_York', 14],
  ['Atlanta', 'US', 33.75, -84.39, 'America/New_York', 16],
  ['Miami', 'US', 25.77, -80.19, 'America/New_York', 14],
  ['Havana', 'CU', 23.13, -82.38, 'America/Havana', 6],
  ['Kingston', 'JM', 18.0, -76.79, 'America/Jamaica', 2],
  ['Port-au-Prince', 'HT', 18.54, -72.34, 'America/Port-au-Prince', 6],
  ['Bogotá', 'CO', 4.61, -74.08, 'America/Bogota', 28],
  ['Quito', 'EC', -0.23, -78.52, 'America/Guayaquil', 9],
  ['Lima', 'PE', -12.04, -77.03, 'America/Lima', 18],
  ['Chicago', 'US', 41.85, -87.65, 'America/Chicago', 20],
  ['Minneapolis', 'US', 44.98, -93.26, 'America/Chicago', 7],
  ['Winnipeg', 'CA', 49.88, -97.15, 'America/Winnipeg', 1],
  ['Dallas', 'US', 32.78, -96.81, 'America/Chicago', 16],
  ['Houston', 'US', 29.76, -95.36, 'America/Chicago', 14],
  ['New Orleans', 'US', 29.95, -90.08, 'America/Chicago', 6],
  ['Mexico City', 'MX', 19.43, -99.13, 'America/Mexico_City', 60],
  ['Guatemala City', 'GT', 14.64, -90.51, 'America/Guatemala', 9],
  ['San José', 'CR', 9.93, -84.08, 'America/Costa_Rica', 3],
  ['Denver', 'US', 39.74, -104.98, 'America/Denver', 8],
  ['Salt Lake City', 'US', 40.76, -111.89, 'America/Denver', 4],
  ['Phoenix', 'US', 33.45, -112.07, 'America/Phoenix', 8],
  ['Calgary', 'CA', 51.05, -114.09, 'America/Edmonton', 4],
  ['Seattle', 'US', 47.61, -122.33, 'America/Los_Angeles', 8],
  ['Vancouver', 'CA', 49.25, -123.12, 'America/Vancouver', 4],
  ['San Francisco', 'US', 37.77, -122.42, 'America/Los_Angeles', 12],
  ['Las Vegas', 'US', 36.17, -115.14, 'America/Los_Angeles', 3],
  ['Los Angeles', 'US', 34.05, -118.24, 'America/Los_Angeles', 22],
  ['Tijuana', 'MX', 32.5, -117.0, 'America/Tijuana', 3],
  ['Anchorage', 'US', 61.22, -149.9, 'America/Anchorage', 1],
  ['Fairbanks', 'US', 64.84, -147.72, 'America/Anchorage', 1],
  ['Papeete', 'PF', -17.53, -149.57, 'Pacific/Tahiti', 1],
  ['Honolulu', 'US', 21.31, -157.86, 'Pacific/Honolulu', 2],
  ['Pago Pago', 'AS', -14.28, -170.7, 'Pacific/Pago_Pago', 1],
  ['Andorra la Vella', 'AD', 42.51, 1.52, 'Europe/Andorra', 1],
  ["St. John's", 'AG', 17.12, -61.84, 'America/Antigua', 1],
  ['The Valley', 'AI', 18.22, -63.06, 'America/Anguilla', 1],
  ['Tirana', 'AL', 41.33, 19.82, 'Europe/Tirane', 2],
  ['Oranjestad', 'AW', 12.52, -70.03, 'America/Aruba', 1],
  ['Mariehamn', 'AX', 60.1, 19.94, 'Europe/Mariehamn', 1],
  ['Sarajevo', 'BA', 43.85, 18.36, 'Europe/Sarajevo', 2],
  ['Bridgetown', 'BB', 13.11, -59.62, 'America/Barbados', 1],
  ['Ouagadougou', 'BF', 12.37, -1.53, 'Africa/Ouagadougou', 10],
  ['Manama', 'BH', 26.23, 50.59, 'Asia/Bahrain', 1],
  ['Bujumbura', 'BI', -3.38, 29.36, 'Africa/Bujumbura', 6],
  ['Porto-Novo', 'BJ', 6.5, 2.6, 'Africa/Porto-Novo', 6],
  ['Gustavia', 'BL', 17.9, -62.85, 'America/St_Barthelemy', 1],
  ['Hamilton', 'BM', 32.29, -64.78, 'Atlantic/Bermuda', 1],
  ['Bandar Seri Begawan', 'BN', 4.89, 114.94, 'Asia/Brunei', 1],
  ['Kralendijk', 'BQ', 12.15, -68.27, 'America/Kralendijk', 1],
  ['Nassau', 'BS', 25.06, -77.34, 'America/Nassau', 1],
  ['Gaborone', 'BW', -24.65, 25.91, 'Africa/Gaborone', 1],
  ['Minsk', 'BY', 53.9, 27.57, 'Europe/Minsk', 5],
  ['Belmopan', 'BZ', 17.25, -88.77, 'America/Belize', 1],
  ['West Island', 'CC', -12.16, 96.82, 'Indian/Cocos', 1],
  ['Bangui', 'CF', 4.36, 18.55, 'Africa/Bangui', 3],
  ['Brazzaville', 'CG', -4.27, 15.27, 'Africa/Brazzaville', 3],
  ['Avarua', 'CK', -21.21, -159.78, 'Pacific/Rarotonga', 1],
  ['Willemstad', 'CW', 12.12, -68.93, 'America/Curacao', 1],
  ['Flying Fish Cove', 'CX', -10.42, 105.68, 'Indian/Christmas', 1],
  ['Nicosia', 'CY', 35.17, 33.36, 'Asia/Nicosia', 1],
  ['Djibouti', 'DJ', 11.59, 43.15, 'Africa/Djibouti', 1],
  ['Roseau', 'DM', 15.3, -61.39, 'America/Dominica', 1],
  ['Laayoune', 'EH', 27.14, -13.19, 'Africa/El_Aaiun', 1],
  ['Asmara', 'ER', 15.34, 38.93, 'Africa/Asmara', 2],
  ['Palikir', 'FM', 6.92, 158.16, 'Pacific/Pohnpei', 1],
  ['Tórshavn', 'FO', 62.01, -6.77, 'Atlantic/Faroe', 1],
  ['Libreville', 'GA', 0.39, 9.45, 'Africa/Libreville', 1],
  ["St. George's", 'GD', 12.05, -61.75, 'America/Grenada', 1],
  ['Cayenne', 'GF', 4.93, -52.33, 'America/Cayenne', 1],
  ['St. Peter Port', 'GG', 49.46, -2.54, 'Europe/Guernsey', 1],
  ['Gibraltar', 'GI', 36.14, -5.35, 'Europe/Gibraltar', 1],
  ['Banjul', 'GM', 13.45, -16.58, 'Africa/Banjul', 1],
  ['Conakry', 'GN', 9.54, -13.68, 'Africa/Conakry', 6],
  ['Basse-Terre', 'GP', 16, -61.73, 'America/Guadeloupe', 1],
  ['Malabo', 'GQ', 3.75, 8.78, 'Africa/Malabo', 1],
  ['Bissau', 'GW', 11.86, -15.6, 'Africa/Bissau', 1],
  ['Georgetown', 'GY', 6.8, -58.16, 'America/Guyana', 1],
  ['Tegucigalpa', 'HN', 14.08, -87.21, 'America/Tegucigalpa', 5],
  ['Zagreb', 'HR', 45.81, 15.98, 'Europe/Zagreb', 2],
  ['Douglas', 'IM', 54.15, -4.48, 'Europe/Isle_of_Man', 1],
  ['St. Helier', 'JE', 49.19, -2.1, 'Europe/Jersey', 1],
  ['Moroni', 'KM', -11.7, 43.26, 'Indian/Comoro', 1],
  ['Basseterre', 'KN', 17.29, -62.73, 'America/St_Kitts', 1],
  ['George Town', 'KY', 19.29, -81.37, 'America/Cayman', 1],
  ['Castries', 'LC', 14, -61.01, 'America/St_Lucia', 1],
  ['Vaduz', 'LI', 47.14, 9.52, 'Europe/Vaduz', 1],
  ['Monrovia', 'LR', 6.3, -10.8, 'Africa/Monrovia', 2],
  ['Maseru', 'LS', -29.32, 27.48, 'Africa/Maseru', 1],
  ['Luxembourg', 'LU', 49.61, 6.13, 'Europe/Luxembourg', 1],
  ['Tripoli', 'LY', 32.88, 13.19, 'Africa/Tripoli', 3],
  ['Casablanca', 'MA', 33.59, -7.62, 'Africa/Casablanca', 18],
  ['Monaco', 'MC', 43.74, 7.42, 'Europe/Monaco', 1],
  ['Chișinău', 'MD', 47.01, 28.86, 'Europe/Chisinau', 1],
  ['Podgorica', 'ME', 42.44, 19.26, 'Europe/Podgorica', 1],
  ['Marigot', 'MF', 18.07, -63.08, 'America/Marigot', 1],
  ['Skopje', 'MK', 42, 21.43, 'Europe/Skopje', 1],
  ['Macau', 'MO', 22.2, 113.55, 'Asia/Macau', 1],
  ['Saipan', 'MP', 15.21, 145.75, 'Pacific/Saipan', 1],
  ['Fort-de-France', 'MQ', 14.61, -61.07, 'America/Martinique', 1],
  ['Nouakchott', 'MR', 18.09, -15.98, 'Africa/Nouakchott', 2],
  ['Brades', 'MS', 16.79, -62.21, 'America/Montserrat', 1],
  ['Valletta', 'MT', 35.9, 14.51, 'Europe/Malta', 1],
  ['Lilongwe', 'MW', -13.97, 33.79, 'Africa/Blantyre', 9],
  ['Nouméa', 'NC', -22.27, 166.45, 'Pacific/Noumea', 1],
  ['Niamey', 'NE', 13.51, 2.11, 'Africa/Niamey', 12],
  ['Kingston', 'NF', -29.05, 167.97, 'Pacific/Norfolk', 1],
  ['Managua', 'NI', 12.13, -86.25, 'America/Managua', 3],
  ['Yaren', 'NR', -0.55, 166.92, 'Pacific/Nauru', 1],
  ['Alofi', 'NU', -19.05, -169.92, 'Pacific/Niue', 1],
  ['Panama City', 'PA', 8.99, -79.52, 'America/Panama', 2],
  ['Saint-Pierre', 'PM', 46.78, -56.18, 'America/Miquelon', 1],
  ['Adamstown', 'PN', -25.07, -130.1, 'Pacific/Pitcairn', 1],
  ['Koror', 'PW', 7.34, 134.48, 'Pacific/Palau', 1],
  ['Asunción', 'PY', -25.29, -57.65, 'America/Asuncion', 3],
  ['Saint-Denis', 'RE', -20.88, 55.45, 'Indian/Reunion', 1],
  ['Victoria', 'SC', -4.62, 55.45, 'Indian/Mahe', 1],
  ['Jamestown', 'SH', -15.94, -5.72, 'Atlantic/St_Helena', 1],
  ['Ljubljana', 'SI', 46.05, 14.51, 'Europe/Ljubljana', 1],
  ['Longyearbyen', 'SJ', 78.22, 15.65, 'Arctic/Longyearbyen', 1],
  ['Bratislava', 'SK', 48.15, 17.11, 'Europe/Bratislava', 3],
  ['Freetown', 'SL', 8.49, -13.24, 'Africa/Freetown', 4],
  ['San Marino', 'SM', 43.94, 12.45, 'Europe/San_Marino', 1],
  ['Paramaribo', 'SR', 5.87, -55.17, 'America/Paramaribo', 1],
  ['Juba', 'SS', 4.85, 31.58, 'Africa/Juba', 5],
  ['São Tomé', 'ST', 0.34, 6.73, 'Africa/Sao_Tome', 1],
  ['San Salvador', 'SV', 13.69, -89.19, 'America/El_Salvador', 3],
  ['Philipsburg', 'SX', 18.03, -63.05, 'America/Lower_Princes', 1],
  ['Mbabane', 'SZ', -26.32, 31.13, 'Africa/Mbabane', 1],
  ['Cockburn Town', 'TC', 21.46, -71.14, 'America/Grand_Turk', 1],
  ["N'Djamena", 'TD', 12.11, 15.04, 'Africa/Ndjamena', 8],
  ['Lomé', 'TG', 6.13, 1.22, 'Africa/Lome', 4],
  ['Dushanbe', 'TJ', 38.54, 68.78, 'Asia/Dushanbe', 5],
  ['Atafu', 'TK', -8.54, -172.5, 'Pacific/Fakaofo', 1],
  ['Dili', 'TL', -8.56, 125.57, 'Asia/Dili', 1],
  ['Ashgabat', 'TM', 37.95, 58.38, 'Asia/Ashgabat', 3],
  ['Port of Spain', 'TT', 10.67, -61.52, 'America/Port_of_Spain', 1],
  ['Funafuti', 'TV', -8.52, 179.19, 'Pacific/Funafuti', 1],
  ['Vatican City', 'VA', 41.9, 12.45, 'Europe/Vatican', 1],
  ['Kingstown', 'VC', 13.16, -61.22, 'America/St_Vincent', 1],
  ['Road Town', 'VG', 18.43, -64.62, 'America/Tortola', 1],
  ['Charlotte Amalie', 'VI', 18.34, -64.93, 'America/St_Thomas', 1],
  ['Mata-Utu', 'WF', -13.28, -176.17, 'Pacific/Wallis', 1],
  ['Pristina', 'XK', 42.67, 21.17, 'Europe/Belgrade', 1],
  ['Mamoudzou', 'YT', -12.78, 45.23, 'Indian/Mayotte', 1],
];

/** The workshop, as far north as the flat map can still centre on. */
export const NORTH_POLE = { lat: 79, lng: -160 };

const MIN = 60_000;
const HOUR = 60 * MIN;
/** One for everyone on Earth, near enough. */
export const TOTAL_PRESENTS = 8_200_000_000;

export interface SantaStop {
  city: string;
  country: string;
  lat: number;
  /** Runs on past ±180 so lines drawn between stops never cut across the whole map. */
  lng: number;
  arrive: number;
  depart: number;
  /** Presents delivered by the time he leaves. */
  delivered: number;
  /** Different countries and territories reached by now, this one included. */
  places: number;
}

export interface SantaTrip extends SantaSeason {
  /** Workshop first and last, cities between. */
  stops: SantaStop[];
}

export type SantaPhase = 'waiting' | 'flying' | 'delivering' | 'returning' | 'home';

export interface SantaState {
  phase: SantaPhase;
  lat: number;
  lng: number;
  /** Compass direction of travel. */
  heading: number;
  last: SantaStop;
  next: SantaStop | null;
  /** Different countries and territories reached so far. */
  done: number;
  /** The next country, however many more stops this one has. */
  nextCountry: SantaStop | null;
  delivered: number;
  speedKmh: number;
}

/** The instant Christmas Day starts in a time zone. */
export function christmasMidnight(year: number, timeZone: string, lng: number): number {
  const wall = Date.UTC(year, 11, 25);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(wall);
    const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    const offset = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute')) - wall;
    if (Number.isFinite(offset)) return wall - offset;
  } catch {
    // A browser that does not know this zone falls back to the sun's midnight.
  }
  return wall - Math.round(lng / 15) * HOUR;
}

const rad = Math.PI / 180;

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const s =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** The copy of a longitude closest to the previous one. */
function unwrap(lng: number, previous: number): number {
  return lng + 360 * Math.round((previous - lng) / 360);
}

const point = (city: City) => ({ lat: city[2], lng: city[3] });

const toNearest = (city: City, others: City[]) =>
  others.length ? Math.min(...others.map((other) => distanceKm(point(city), point(other)))) : 0;

/** A short way round one time zone's cities, finishing close to the next zone's. */
function shortestOrder(start: { lat: number; lng: number }, cities: City[], ahead: City[]): City[] {
  // Everything below is a number into this list; 0 is where he comes from.
  const points = [start, ...cities.map(point)];
  const exit = [0, ...cities.map((city) => toNearest(city, ahead))];
  const known = new Float64Array(points.length ** 2).fill(-1);
  const gap = (a: number, b: number) => {
    const at = a * points.length + b;
    if (known[at] < 0) known[at] = known[b * points.length + a] = distanceKm(points[a], points[b]);
    return known[at];
  };

  const left = new Set(cities.map((_, i) => i + 1));
  const order = [0];
  while (left.size) {
    const from = order[order.length - 1];
    let best = 0;
    for (const i of left) if (!best || gap(from, i) < gap(from, best)) best = i;
    left.delete(best);
    order.push(best);
  }
  // Nearest-first leaves stragglers; turning stretches of the path round picks them up.
  for (let improved = true; improved; ) {
    improved = false;
    for (let a = 1; a < order.length; a += 1) {
      for (let b = a + 1; b < order.length; b += 1) {
        const leave = (last: number) => (b + 1 < order.length ? gap(last, order[b + 1]) : exit[last]);
        const now = gap(order[a - 1], order[a]) + leave(order[b]);
        const turned = gap(order[a - 1], order[b]) + leave(order[a]);
        if (turned < now - 1) {
          order.splice(a, b - a + 1, ...order.slice(a, b + 1).reverse());
          improved = true;
        }
      }
    }
  }
  return order.slice(1).map((i) => cities[i - 1]);
}

/** Midnight in every zone on the trip, a few at a time so a slow phone never stalls on it. */
export async function loadSantaTrip(season: SantaSeason): Promise<SantaTrip> {
  const midnights = new Map<string, number>();
  for (const [i, city] of SANTA_CITIES.entries()) {
    if (!midnights.has(city[4])) midnights.set(city[4], christmasMidnight(season.year, city[4], city[3]));
    if (i % 40 === 39) await new Promise((resume) => setTimeout(resume));
  }
  return buildSantaTrip(season, midnights);
}

export function buildSantaTrip(season: SantaSeason, known = new Map<string, number>()): SantaTrip {
  const byMidnight = new Map<number, City[]>();
  for (const city of SANTA_CITIES) {
    const midnight = known.get(city[4]) ?? christmasMidnight(season.year, city[4], city[3]);
    byMidnight.set(midnight, [...(byMidnight.get(midnight) ?? []), city]);
  }
  const midnights = [...byMidnight.keys()].sort((a, b) => a - b);
  const weightTotal = SANTA_CITIES.reduce((sum, city) => sum + city[5], 0);

  const stops: SantaStop[] = [
    { city: '', country: '', ...NORTH_POLE, arrive: season.opens, depart: season.takeoff, delivered: 0, places: 0 },
  ];
  let weight = 0;
  const seen = new Set<string>();

  midnights.forEach((midnight, i) => {
    const ahead = byMidnight.get(midnights[i + 1]) ?? [];
    const order = shortestOrder(stops[stops.length - 1], byMidnight.get(midnight) ?? [], ahead);

    // The first city gets him on the stroke of midnight; the rest share the time until the
    // next zone's midnight (never more than an hour), longer legs getting more of it.
    const until = Math.min(midnights[i + 1] ?? midnight + HOUR / 2, midnight + HOUR);
    const legs = order.map((c, k) => 300 + (k + 1 < order.length ? distanceKm(point(c), point(order[k + 1])) : toNearest(c, ahead)));
    const legTotal = legs.reduce((a, b) => a + b, 0);
    let clock = midnight;
    order.forEach((c, k) => {
      const slot = ((until - midnight) * legs[k]) / legTotal;
      weight += c[5];
      seen.add(c[1]);
      stops.push({
        city: c[0],
        country: c[1],
        lat: c[2],
        lng: unwrap(c[3], stops[stops.length - 1].lng),
        arrive: clock,
        depart: clock + Math.min(MIN, slot * 0.25),
        delivered: Math.round((TOTAL_PRESENTS * weight) / weightTotal),
        places: seen.size,
      });
      clock += slot;
    });
  });

  stops.push({
    city: '',
    country: '',
    lat: NORTH_POLE.lat,
    lng: unwrap(NORTH_POLE.lng, stops[stops.length - 1].lng),
    arrive: season.home,
    depart: season.home,
    delivered: TOTAL_PRESENTS,
    places: seen.size,
  });
  return { ...season, stops };
}

/** A point part-way along the shortest path, and the compass direction there. */
function along(a: SantaStop, b: SantaStop, f: number): { lat: number; lng: number; heading: number } {
  const v = (p: SantaStop) => [
    Math.cos(p.lat * rad) * Math.cos(p.lng * rad),
    Math.cos(p.lat * rad) * Math.sin(p.lng * rad),
    Math.sin(p.lat * rad),
  ];
  const [p, q] = [v(a), v(b)];
  const angle = Math.acos(Math.min(1, Math.max(-1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2])));
  const at = (t: number) => {
    if (angle < 1e-6) return { lat: a.lat, lng: a.lng };
    const [s, u] = [Math.sin((1 - t) * angle) / Math.sin(angle), Math.sin(t * angle) / Math.sin(angle)];
    const [x, y, z] = p.map((value, i) => s * value + u * q[i]);
    return { lat: Math.atan2(z, Math.hypot(x, y)) / rad, lng: unwrap(Math.atan2(y, x) / rad, a.lng + (b.lng - a.lng) * t) };
  };
  const here = at(f);
  const [from, to] = [at(Math.max(0, f - 0.005)), at(Math.min(1, f + 0.005))];
  const heading =
    Math.atan2((to.lng - from.lng) * Math.cos(here.lat * rad), to.lat - from.lat) / rad;
  return { ...here, heading: (heading + 360) % 360 };
}

/** Index of the last stop he has reached. */
function reached(trip: SantaTrip, now: number): number {
  let low = 0;
  let high = trip.stops.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (trip.stops[mid].arrive <= now) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function santaAt(trip: SantaTrip, now: number): SantaState {
  const { stops } = trip;
  const i = reached(trip, now);
  const last = stops[i];
  const next = stops[i + 1] ?? null;
  const before = i > 0 ? stops[i - 1].delivered : 0;
  const cities = stops.length - 2;
  const done = last.places;
  const nextCountry = stops.slice(i + 1).find((stop) => stop.country !== last.country) ?? null;

  if (!next || now < last.depart) {
    const stay = last.depart - last.arrive;
    const share = i === 0 || !stay ? 1 : Math.min(1, Math.max(0, (now - last.arrive) / stay));
    return {
      phase: !next ? 'home' : i === 0 ? 'waiting' : 'delivering',
      lat: last.lat,
      lng: last.lng,
      heading: next ? along(last, next, 0).heading : 0,
      last,
      next,
      done,
      nextCountry,
      delivered: Math.round(before + (last.delivered - before) * share),
      speedKmh: 0,
    };
  }
  const flight = next.arrive - last.depart;
  const f = (now - last.depart) / flight;
  // Ease in and out of each stop, so he never starts or stops dead.
  const eased = f * f * (3 - 2 * f);
  return {
    phase: i === cities ? 'returning' : 'flying',
    ...along(last, next, eased),
    last,
    next,
    done,
    nextCountry,
    delivered: last.delivered,
    speedKmh: Math.round(((distanceKm(last, next) * 6 * f * (1 - f)) / flight) * HOUR),
  };
}

/** Everywhere he has been, ending where he is now. */
export function santaTrail(trip: SantaTrip, now: number): GeoJSON.FeatureCollection {
  const { stops } = trip;
  const i = reached(trip, now);
  const here = santaAt(trip, now);
  const features: GeoJSON.Feature[] = [];
  const line = (from: number[], to: number[], recent: boolean) =>
    features.push({
      type: 'Feature',
      properties: { kind: recent ? 'recent' : 'path' },
      geometry: { type: 'LineString', coordinates: greatCircleLine(from, to) },
    });
  for (let k = 1; k <= i; k += 1) line([stops[k - 1].lng, stops[k - 1].lat], [stops[k].lng, stops[k].lat], k > i - 5);
  if (now > stops[i].depart) line([stops[i].lng, stops[i].lat], [here.lng, here.lat], true);
  return { type: 'FeatureCollection', features };
}
