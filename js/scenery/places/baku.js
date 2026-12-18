// Baku City Circuit, Azerbaijan. What makes it Baku: the 12th-century sandstone walls, buttresses, arched gates and
// round bastions of Icherisheher (the Old City) pressing on the left of the climb from Turn 7 through Turn 8,
// the ribbed Maiden Tower beside the run down to the seafront, colonnaded Government House behind the paddock,
// the 2.2 km Neftchilar Avenue straight with Seaside National Park and the Caspian on the right, the Crescent Hotel
// arch in the bay, and the three Flame Towers with structural ribs and LED flame curtains on Highland Park.
import { fabric, nameOn, heights, inPoly, s01, patches, exactClear } from './b-common.js';
import { matOf, localFrame, roofPlant } from '../landmark-kit.js';

// Corner-exact rotated-rectangle reserve so wide city blocks & landmarks never let trunks (<3 m) or crowns clip corners.
function reserveRect(kit, x, z, w, d, rot, pad = 3) {
  const sn = Math.sin(rot), cs = Math.cos(rot);
  const cell = Math.max(18, Math.min(32, Math.min(w, d)));
  const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
  const sx = w / nx, sz = d / nz, r = 0.5 * Math.hypot(sx, sz) + pad;
  for (let ix = 0; ix < nx; ix++) {
    const lx = ((ix + 0.5) / nx - 0.5) * w;
    for (let iz = 0; iz < nz; iz++) {
      const lz = ((iz + 0.5) / nz - 0.5) * d;
      kit.reserve({ x: x + lx * cs + lz * sn, z: z - lx * sn + lz * cs, r });
    }
  }
}

// x, z, across, along, heading, height, name
const FABRIC = [
// @gen --dist 400 --min 260 --max 360 --emit
  [1313,-273,33,177,1.23,166,"Crescent Hotel"],[1502,-733,35,172,0.25,52,"Port Baku Towers"],[1445,-724,30,162,0.25,52,"Port Baku Towers"],[1388,-717,25,146,0.25,52,"Port Baku Towers"],[1401,-775,30,40,0.25,52,"Port Baku Towers"],[586,-163,62,157,-1.17,21,"Park Boulevard"],[398,-239,83,92,-2.71,18,"S\u0259rh\u0259d Qo\u015funlar\u0131 Xidm\u0259ti"],
  [-1028,136,50,85,1.29,14],[-1012,98,30,45,1.29,14],[-1081,131,20,30,2.86,14],[1150,-570,51,78,-2.75,84,"JW Marriott Absheron Baku Ho"],[1424,-517,64,239,1.76,18,"Crescent Mall"],[484,-1038,107,121,1.94,31,"Azerbaijan State University "],[194,-487,21,85,2.00,18],
  [119,-458,31,55,2.00,18],[115,-498,15,70,2.00,18],[205,-511,15,35,2.00,18],[-683,648,44,92,-0.44,30,"Four Seasons"],[39,-258,26,90,1.98,13],[25,-221,31,45,1.98,13],[126,-276,15,61,-2.73,13],
  [94,-287,15,35,1.98,13],[872,-410,26,274,-1.16,5,"Baku City Circuit"],[559,-310,11,88,-2.83,86,"Hilton"],[560,-331,5,49,-2.83,86,"Hilton"],[544,-328,5,44,-2.83,86,"Hilton"],[574,-287,5,34,-2.83,86,"Hilton"],[-921,158,10,80,2.21,13,"Az\u0259rbaycan D\u00f6vl\u0259t \u0130qtisad Un"],
  [-876,168,10,60,-2.50,13,"Az\u0259rbaycan D\u00f6vl\u0259t \u0130qtisad Un"],[-923,184,15,30,-2.50,13,"Az\u0259rbaycan D\u00f6vl\u0259t \u0130qtisad Un"],[-952,200,20,20,2.21,13,"Az\u0259rbaycan D\u00f6vl\u0259t \u0130qtisad Un"],[1270,-462,23,30,-1.41,210,"Crescent City Tower 1"],[1251,-452,10,19,0.16,210,"Crescent City Tower 1"],[1275,-477,5,35,-1.41,210,"Crescent City Tower 1"],[-1040,293,26,99,2.86,13,"134 sayl\u0131 M\u0259kt\u0259b"],
  [-1063,242,15,46,-1.85,13,"134 sayl\u0131 M\u0259kt\u0259b"],[-1073,327,15,21,-1.85,13,"134 sayl\u0131 M\u0259kt\u0259b"],[1354,-503,31,34,-1.14,170,"City Tower"],[1371,-517,10,21,0.43,170,"City Tower"],[1342,-518,5,34,-1.14,170,"City Tower"],[-972,276,20,79,-0.27,21,"Baku City Executive Power"],[-954,314,15,35,1.30,21,"Baku City Executive Power"],
  [-926,258,20,20,-0.27,21,"Baku City Executive Power"],[812,-515,14,105,-1.16,34,"House of Government"],[861,-503,15,48,0.41,34,"House of Government"],[788,-471,15,48,0.41,34,"House of Government"],[419,-418,40,51,1.99,11,"Azerbaijan State Pedagogical"],[470,-365,20,101,1.99,11,"Azerbaijan State Pedagogical"],[460,-450,15,51,1.99,11,"Azerbaijan State Pedagogical"],
  [451,-389,15,40,-2.72,11,"Azerbaijan State Pedagogical"],[988,-808,10,175,1.90,13],[917,-837,15,70,1.90,13],[902,-804,10,39,-2.81,13],[1025,-830,10,30,1.90,13],[-1073,367,15,53,1.35,27],[-1097,399,19,29,-0.22,27],
  [-1056,391,19,25,-0.22,27],[-1077,399,10,19,1.35,27],[-980,582,54,75,-2.05,8,"Azerbaijan State Philharmoni"],[268,-548,31,61,-2.72,14],[220,-549,10,56,1.99,14],[247,-513,15,36,1.99,14],[-709,786,15,66,1.06,21,"Socar Transportation Departm"],
  [-752,790,15,35,2.63,21,"Socar Transportation Departm"],[-699,820,15,35,2.63,21,"Socar Transportation Departm"],[-729,811,20,25,1.06,21,"Socar Transportation Departm"],[-1138,410,45,56,-0.27,18,"D\u00f6vl\u0259t \u0130dar\u0259\u00e7ilik Akademiyas"],[-1145,358,15,40,-0.27,18,"D\u00f6vl\u0259t \u0130dar\u0259\u00e7ilik Akademiyas"],[72,-358,49,63,0.34,13],[560,-835,35,49,0.37,8],
  [626,-856,29,44,-1.20,8],[645,-827,19,30,-1.20,8],[584,-860,19,30,-1.20,8],[598,-819,19,25,-1.20,8],[1483,-631,35,61,-1.06,10,"Port Baku Mall"],[1431,-640,30,41,-1.06,10,"Port Baku Mall"],[1422,-698,20,50,-2.63,10,"Port Baku Mall"],
  [1479,-704,15,55,-2.63,10,"Port Baku Mall"],[-830,36,55,59,-1.24,8],[1064,-1125,78,96,-2.80,18,"Azerbaijan Railways CJSC"],[-249,86,42,62,2.23,14],[861,-667,16,120,1.95,27],[-40,-44,44,59,-1.01,14,"The Museum Centre"],[-1063,509,44,52,-1.48,18],
  [-770,-12,16,76,-1.22,14,"City Center / Monolit"],[-764,27,10,71,-1.22,14,"City Center / Monolit"],[-735,-3,15,26,0.35,14,"City Center / Monolit"],[905,-979,15,168,-1.21,11],[959,-980,20,34,-1.21,11],[877,-927,10,61,0.36,11],[847,-943,10,34,-1.21,11],
  [153,52,37,86,-2.74,14,"Baku Business Center"],[-1259,433,15,110,1.28,18],[-1313,458,20,64,2.85,18],[-1223,480,15,55,2.85,18],[-959,-122,48,108,1.87,14],[-1229,328,30,108,-1.85,11],[-1285,362,20,65,-0.28,11],
  [648,-638,16,105,-1.19,27],[1047,-791,15,117,-1.26,13],[1088,-747,15,66,-1.26,13],[1104,-781,15,39,0.31,13],[-845,-95,48,87,1.89,11],[-1101,627,23,78,2.81,30,"Prezident Aparat\u0131"],[1336,-605,73,81,1.87,13],
  [-787,103,40,53,0.44,14,"Azerbaijan National Academy "],[-793,768,39,40,2.67,27,"Heydar Aliyev foundation"],[108,-132,42,44,1.97,18],[-1151,4,15,93,0.50,18],[-1200,9,15,64,0.50,18],[-1159,53,15,46,2.07,18],[-1194,-28,15,30,2.07,18],
  [3,-307,55,56,-1.24,13],[1279,-584,20,68,-2.84,56],[1260,-552,20,36,-1.26,56],[-1230,633,10,50,-3.10,24,"Nazirl\u0259r Kabineti"],[-1218,672,10,40,-3.10,24,"Nazirl\u0259r Kabineti"],[-1221,596,10,35,-3.10,24,"Nazirl\u0259r Kabineti"],[-1207,704,10,35,-3.10,24,"Nazirl\u0259r Kabineti"],
  [-1213,565,10,35,-3.10,24,"Nazirl\u0259r Kabineti"],[-1047,-37,15,70,2.01,11],[-1034,38,10,50,0.44,11],[-1009,31,20,20,0.44,11],[-1051,-10,10,40,2.01,11],[1011,-908,15,113,-1.23,13],[929,-927,15,49,-1.23,13],
  [1048,-953,15,46,0.34,13],[955,-912,10,30,0.34,13],[-1080,81,15,75,2.07,40],[-1064,48,15,30,-2.64,40],[-1084,47,10,20,2.07,40],[121,-194,15,90,-1.16,14],[145,-232,15,35,0.41,14],
  [-896,49,46,50,1.84,11],[1186,-427,43,85,1.88,8,"Bak\u0131 D\u0259niz Va\u011fzal\u0131"],[1076,-619,21,57,1.98,18],[1046,-636,15,36,-2.73,18],[559,-406,20,82,2.00,21,"BEGOC Business Center"],[545,-436,21,46,-2.71,21,"BEGOC Business Center"],[832,-714,16,104,-1.19,18],
  [-981,-228,24,88,-1.27,49],[-955,-259,19,20,-1.27,49],[-1215,47,21,82,-2.68,40],[-1222,85,21,26,-1.11,40],[-857,776,10,51,-0.53,18],[-837,729,15,31,-0.53,18],[-815,730,10,25,1.04,18],
  [-879,795,10,25,-0.53,18],[505,-247,18,68,-1.16,30,"Park Inn Radisson"],[-684,1188,56,94,-0.17,18,"Baku Sports Hall"],[680,-742,29,42,1.95,40,"Landmark-III"],[-853,125,15,41,2.13,14,"Institute of Manuscripts of "],[-821,119,10,40,-2.59,14,"Institute of Manuscripts of "],[-853,154,10,35,-2.59,14,"Institute of Manuscripts of "],
  [670,-588,16,105,-1.19,27],[33,-462,34,63,1.90,14],[-661,-69,20,105,1.89,14],[527,-662,30,56,-2.73,14],[-68,-129,19,44,-2.57,9],[-49,-150,24,29,-2.57,9],[-34,-166,10,19,2.14,9],
  [152,-585,47,50,0.38,18],[929,-894,39,40,0.35,40],[-1000,676,15,60,2.68,11],[-1011,653,20,25,-2.04,11],[-1030,686,15,30,-2.04,11],[1201,-675,27,51,1.89,70],[206,-241,35,54,2.02,9,"InterContinental"],
  [-1143,588,26,84,-1.88,14],[362,-319,36,68,2.00,11],[371,-354,15,20,-2.71,11],[59,-113,37,51,1.94,9,"Azerbaijan State Maritime Ac"],[-1310,63,20,72,-2.87,40],[-1345,51,21,40,-1.30,40],[-971,-185,44,102,1.88,11],
  [319,-158,10,106,2.00,9],[350,-199,15,37,-2.71,9],[-431,156,32,44,2.23,18],[-244,-10,37,69,0.70,9],[-448,14,37,58,0.63,9],[-74,-551,28,55,1.89,52],[-635,1070,20,114,-1.73,14,"Azerbaijan Carpet Museum"],
  [-678,1040,25,40,-1.73,14,"Azerbaijan Carpet Museum"],[-585,1053,20,30,-0.16,14,"Azerbaijan Carpet Museum"],[-533,462,36,50,2.29,9],[-560,-61,45,46,0.33,9],[-693,955,34,39,-0.36,14,"International Mugham Center "],[-695,917,15,20,-0.36,14,"International Mugham Center "],[-697,980,10,25,1.21,14,"International Mugham Center "],
  [-913,-46,15,49,0.31,9,"189-190 sayl\u0131 m\u0259kt\u0259b"],[-953,-64,10,50,-1.26,9,"189-190 sayl\u0131 m\u0259kt\u0259b"],[-969,-7,15,20,0.31,9,"189-190 sayl\u0131 m\u0259kt\u0259b"],[-979,-30,10,30,-1.26,9,"189-190 sayl\u0131 m\u0259kt\u0259b"],[-986,-10,15,15,-1.26,9,"189-190 sayl\u0131 m\u0259kt\u0259b"],[-665,557,10,50,2.50,9],[-637,559,10,37,0.93,9],
  [-634,586,10,30,2.50,9],[73,-315,14,86,2.00,9],[95,-346,20,24,-2.71,9],[484,-930,35,60,1.94,18],[499,-883,15,55,1.94,18],[473,-894,15,25,0.36,18],[-1054,427,22,45,-3.08,27],
  [722,-641,17,51,-2.76,40],[-221,-666,26,67,1.88,70,"Sapphire Hotel"],[46,-162,15,59,-1.16,9],[19,-180,15,39,0.41,9],[780,-662,17,51,-2.76,40],[-420,117,16,84,-2.47,14],[-1064,-150,53,75,-1.24,11],
  [1132,-647,24,45,-1.16,56],[-296,48,37,45,0.67,18],[-395,99,23,86,0.65,9],[-150,-156,10,65,-1.31,9],[-126,-133,15,20,-1.31,9],[-152,-174,10,25,-2.88,9],[-145,-146,10,20,-1.31,9],
  [-781,1109,36,80,-2.63,24],[-568,493,36,44,2.30,9],[408,-465,15,75,1.99,18],[429,-491,15,15,1.99,18],[261,-267,30,56,-1.14,14,"Rabit\u0259 v\u0259 \u0130T Nazirliyi"],[-962,692,32,47,2.67,11],[-749,-254,45,74,-1.26,11],
  [-825,-167,37,55,-1.24,24,"Ministry of Internal Affairs"],[-551,-13,15,61,-1.24,11,"Az\u0259rbaycan H\u0259mkarlar \u0130ttifaq"],[-524,-6,15,15,0.33,11,"Az\u0259rbaycan H\u0259mkarlar \u0130ttifaq"],[-568,9,15,15,0.33,11,"Az\u0259rbaycan H\u0259mkarlar \u0130ttifaq"],[492,-576,15,47,1.99,8],[507,-536,20,21,1.99,8],[494,-552,11,20,0.42,8],
  [-802,-51,30,35,-2.81,34],[-187,-718,34,44,1.86,70],[-1108,830,25,111,-3.12,9],[-650,-156,43,55,0.31,8],[213,-176,16,43,0.43,18,"Cool Bears Game Studio"],[229,-199,14,31,-1.14,18,"Cool Bears Game Studio"],[1024,-1002,27,48,-2.80,56],
  [701,-901,15,83,1.94,5],[742,-869,10,75,0.37,5],[709,-880,15,20,0.37,5],[731,-873,10,20,0.37,5],[636,-680,21,64,-1.19,9,"Old Mill"],[1061,-617,25,28,-2.73,56],[-935,69,15,58,-2.91,11],
  [-954,53,15,19,-2.91,11],[-950,82,10,20,-1.34,11],[-934,771,16,74,-2.05,9],[-957,795,16,34,-2.05,9],[-941,785,15,16,-0.48,9],[-1075,467,10,69,-1.48,9,"Q\u0259rb Universiteti"],[-1049,478,16,20,-1.48,9,"Q\u0259rb Universiteti"],
  [1102,-704,15,69,-1.25,27],[1132,-693,20,25,0.32,27],[347,-565,30,42,1.97,9],[-123,-61,16,49,2.19,11],[-157,-75,10,47,0.62,11],[592,-758,16,101,1.95,9],[542,-769,15,42,-2.76,9],
  [352,-939,19,96,1.96,18],[293,-915,20,28,-2.75,18],[411,-966,15,33,-2.75,18],[-571,183,15,49,0.21,8],[-600,187,15,44,0.21,8],[-582,201,15,20,0.21,8],[-576,220,10,20,1.78,8],
  [617,-467,10,90,0.43,18],[587,-500,15,19,2.00,18],[620,-427,15,19,2.00,18],[5,-523,37,55,1.91,9],[421,-641,15,73,-1.16,21],[240,-141,32,38,0.42,9],[-102,-359,15,80,-1.26,14],
  [-81,-401,15,53,0.32,14],[727,-802,11,59,1.95,18],[701,-809,15,21,-2.76,18],[741,-822,16,20,1.95,18],[31,-357,25,43,-2.81,9],[3,-360,19,25,1.90,9],[225,-28,26,34,2.00,11],
  [205,-48,15,26,0.43,11],[-1318,189,36,44,-0.29,40],[839,-801,30,47,1.96,8],[-1159,753,15,70,0.12,11],[-1187,729,15,36,1.69,11],[-1182,756,20,21,1.69,11],[-79,-707,25,112,1.84,14],
  [-401,9,33,50,-0.94,9],[-1282,496,26,50,1.56,40],[569,-592,14,48,-2.72,9],[543,-599,15,28,-1.15,9],[196,-606,34,52,0.42,9],[-728,-201,32,62,-1.24,15,"M\u0259rk\u0259zi Univermaq"],[-1049,575,32,33,-1.67,10,"Venesiya Plaza"],
  [896,-719,17,54,0.38,14],[-316,119,15,56,-0.92,9],[-290,120,15,20,0.65,9],[-1127,252,10,73,2.87,9],[-1113,286,15,35,-1.84,9],[-1107,228,15,15,-1.84,9],[-110,-105,28,44,-2.57,8],
  [977,-846,27,42,1.91,22,"Dol\u00e7asaray"],[1095,-1039,14,93,1.90,30],[1065,-1006,15,29,-2.82,30],[381,-669,11,100,1.99,18],[-794,-393,42,77,1.92,13],[-620,534,15,49,-2.37,9],[-594,532,15,25,-0.80,9],
  [576,-170,26,53,1.96,9],[-845,-18,15,57,-1.25,9],[-870,-33,10,30,0.32,9],[-915,855,14,108,-2.66,9],[-904,912,15,19,-1.09,9],[-856,-349,13,177,0.33,18],[-1154,885,17,92,0.08,30],
  [535,-299,35,37,-1.19,9],[-472,-44,24,62,2.23,9],[-48,-647,10,100,-1.25,11],[-26,-627,10,70,-1.25,11],[-66,-630,10,25,-1.25,11],[-4,-648,15,15,0.32,11],[699,-703,16,42,1.95,9],
  [704,-725,16,21,-2.76,9],[-576,446,23,61,-0.89,8],[862,-894,16,89,0.41,9],[892,-867,15,16,1.98,9],[573,-548,32,42,-1.17,9],[56,-696,39,51,1.91,9],[19,-701,15,15,1.91,9],
  [68,-677,5,40,1.91,9],[1254,-746,20,48,-1.28,63],[-477,-279,38,68,-1.27,9],[-453,122,15,51,0.33,9],[176,-522,28,44,-1.15,9,"State Theater for Young Spec"],[253,-641,14,71,-2.71,9],[248,-608,15,24,-1.14,9],
  [129,-886,46,65,1.84,11,"Baku Academy of Music"],[-225,-579,25,58,-1.27,40],[362,-495,15,57,0.41,9],[367,-520,15,16,0.41,9],[-884,-213,43,60,-1.27,8],[-669,-220,45,47,0.31,8],[-370,95,22,61,0.65,9],
  [-519,-427,15,47,0.29,40],[-549,-431,21,29,-1.28,40],[-527,-411,10,21,0.29,40],[-1077,992,31,65,-1.91,8,"Green Theatre"],[-1089,1013,16,35,-1.91,8,"Green Theatre"],[1271,-693,18,48,1.88,63],[98,-225,10,77,-1.17,9],
  [68,-73,25,40,1.95,9,"S\u0259f\u0259rb\u0259rlik v\u0259 H\u0259rbi Xidm\u0259t\u0259"],[-971,376,21,30,0.47,11],[443,-553,16,53,-1.16,9],[351,-745,32,56,0.40,9],[-779,932,10,93,-0.84,9],[-776,939,5,59,-0.84,9],[-837,929,10,39,3.07,9],
  [-827,955,14,20,3.07,9],[-825,903,10,24,3.07,9],[-814,887,10,19,-1.65,9],[-123,-386,25,77,-1.26,8],[492,-417,19,38,-2.72,49],[-1230,199,30,35,1.29,9],[-1253,244,15,50,-0.28,9],
  [468,-282,31,36,0.43,9],[-118,-737,36,60,-1.31,18,"A\u011f\u0131r cinay\u0259tl\u0259r m\u0259hk\u0259m\u0259si"],[447,-499,24,46,0.43,9],[139,-849,29,70,1.84,21],[580,-1051,31,35,-0.87,56],[1021,-857,29,34,0.34,26],[131,-791,46,56,0.26,8],
  [-404,-109,32,54,2.22,9],[140,-647,30,57,0.33,9],[-329,263,26,35,0.63,9,"Az\u0259rbaycan D\u00f6vl\u0259t Kukla Teat"],[-437,269,18,40,0.17,14],[-590,150,25,39,-1.36,8],[-584,130,10,19,-1.36,8],[71,-597,16,53,1.95,18],
  [66,-618,19,26,-2.76,18],[-189,-77,16,60,-2.50,11],[483,-646,20,48,1.99,9],[-616,-237,40,49,-2.83,8],[-684,-275,44,45,-1.28,11],[488,-301,29,38,0.43,9],[104,-631,30,55,-2.81,9],
  [-489,-346,26,42,-1.31,49,"ISR Plaza"],[527,-475,16,73,1.99,16],[268,-216,16,55,-1.13,18],[-1139,75,10,64,-1.06,14],[1190,-729,16,63,-1.28,18],[1176,-700,19,31,0.29,18],[1327,-711,19,46,1.89,63],
  [-789,-297,24,37,-2.81,40],[-765,-294,16,19,1.90,40],[-1084,447,17,47,1.68,14],[-779,836,15,73,-0.54,9],[1196,-788,10,60,1.80,9,"\u0130lyas \u018ff\u0259ndiyev ad\u0131na Elitar"],[1143,-796,10,58,-2.91,9,"\u0130lyas \u018ff\u0259ndiyev ad\u0131na Elitar"],[1158,-787,15,15,1.80,9,"\u0130lyas \u018ff\u0259ndiyev ad\u0131na Elitar"],
  [1218,-803,10,20,1.80,9,"\u0130lyas \u018ff\u0259ndiyev ad\u0131na Elitar"],[-835,1048,15,44,-1.10,21],[-804,1061,20,25,0.47,21],[-346,153,26,27,2.23,18],[1309,-763,19,46,-1.27,63],[274,-959,26,40,0.32,56],[-346,49,14,66,-2.51,18],
  [-628,-282,19,38,-1.24,40],[-621,-304,10,19,0.33,40],[665,-712,14,55,0.38,11,"Landmark II"],[-512,-65,17,68,-2.73,10],[547,-905,21,46,-1.20,40],[-326,166,15,41,2.26,18],[314,-238,15,48,-1.15,9],
  [338,-227,14,25,0.42,9],[-779,-350,35,74,-1.30,8],[-15,-571,15,62,-1.25,10,"Maliyy\u0259 bazarlar\u0131na n\u0259zar\u0259t "],[-1,-602,15,36,0.32,10,"Maliyy\u0259 bazarlar\u0131na n\u0259zar\u0259t "],[-717,631,27,46,2.70,5],[-199,-433,31,62,-1.26,11],[39,-413,15,46,-1.26,18],
  [-981,1006,43,52,-0.02,9,"Ulduz palace"],[442,-805,10,70,-1.16,18],[473,-803,15,19,0.41,18],[434,-793,5,35,-1.16,18],[455,-818,5,35,-1.16,18],[1180,-898,10,66,0.18,14],[1152,-916,10,39,1.76,14],
  [1161,-866,10,39,1.76,14],[479,-667,16,54,1.99,14],[-825,-216,14,53,-1.27,14],[-834,-244,14,53,-1.27,14],[-812,-236,14,14,0.30,14],[-835,805,20,51,2.60,9],[373,-575,26,29,-1.17,9],
  [-1164,-189,15,62,-2.90,8],[-1195,-144,10,39,-1.33,8],[-1181,-177,15,24,-1.33,8],[-1185,-194,10,24,-1.33,8],[-1189,-209,10,24,-1.33,8],[76,-551,24,50,-2.80,9],[1039,-685,13,47,-1.29,27],
  [-1233,138,23,43,-3.07,34],[-224,-461,26,34,1.90,49],[-25,-351,19,35,-1.23,11],[-28,-327,15,24,-2.81,11],[-85,-120,20,40,0.57,9],[-1307,125,14,59,1.24,30],[-1324,129,5,49,1.24,30],
  [461,-778,16,58,-1.14,18],[487,-773,14,16,0.43,18],[-152,-270,32,45,-1.24,11],[-765,-60,25,34,-2.82,14],[396,-533,15,50,-1.16,9],[-490,-104,16,54,-1.26,9],[-462,-97,15,16,0.31,9],
  [-302,-308,33,51,1.90,14,"X\u0259qani Ticar\u0259t M\u0259rk\u0259zi"],[-49,-503,30,45,0.32,8],[605,-702,20,39,0.38,9,"Landmark-1"],[-173,-176,30,39,-2.83,9],[-169,-595,37,52,1.87,9],[-1015,-8,16,50,-2.98,24],[-1021,772,30,39,-3.11,9],
  [633,-719,29,29,-1.42,8,"Rotunda"],[-55,-753,36,58,1.82,9],[-1010,202,17,40,2.86,9],[-932,112,26,26,0.25,9],[-348,-57,25,34,-0.92,27],[375,-1006,19,56,-1.22,18],[401,-993,15,24,0.35,18],
  [341,-988,10,29,0.35,18],[529,-521,16,60,-1.15,9],[338,-597,22,38,-1.16,9],[-14,-135,16,34,2.15,14,"Boutique Hotel Avenue / Buti"],[-1371,14,23,31,-1.17,48,"Nizami Residence"],[-939,10,9,65,1.89,8],[-922,-8,14,20,1.89,8],
  [-182,-346,37,38,-1.25,14],[532,-957,20,39,-1.18,49],[483,-500,16,42,1.99,21],[66,-435,15,36,-2.88,18],[1262,-719,36,48,1.89,9],[1077,-865,14,64,-2.82,9],[1051,-882,15,24,-1.25,9],
  [659,-791,31,37,-2.75,5],[-158,27,22,28,0.64,11],[-1157,243,16,72,2.89,9],[-1100,173,15,41,-0.30,9],[-1226,285,14,89,-1.86,9],[761,-1124,27,29,0.38,56],[480,-712,17,47,1.97,14],
  [-1177,121,15,44,0.44,11],[-1206,113,15,31,2.01,11],[-614,380,22,51,-0.76,9],[320,-971,37,43,-2.83,18],[-777,-118,15,48,-2.81,14],[-797,-129,14,15,-1.24,14],[-971,61,22,23,-1.33,27],
  [771,-909,11,50,0.34,11],[779,-872,11,25,0.34,11],[-725,-415,41,46,-1.26,11],[1139,-943,10,79,-1.24,9],[1160,-988,10,60,0.33,9],[-537,77,17,37,-1.50,8,"Underground Bath of Baku"],[-807,817,15,55,2.57,9],
  [-713,-370,40,44,1.85,11],[-210,-170,27,39,-1.28,9],[-649,-338,39,40,1.85,11],[502,-626,16,38,-1.17,9],[-41,-597,22,57,-1.25,11],[-1125,307,25,34,-1.84,9],[-201,-28,18,42,0.62,11],
  [188,-807,15,56,0.26,8],[162,-821,15,29,1.83,8],[172,-782,15,29,1.83,8],[-58,-207,27,35,-2.83,9],[501,-741,14,53,0.42,14,"Azerbaijan Airlines CJSC"],[-1262,8,16,68,-1.11,11],[-1281,41,15,26,0.46,11],
  [202,-683,27,43,-2.70,9],[-147,-545,15,55,-2.83,9],[-163,-519,15,30,-1.26,9],[-171,-561,10,20,-1.26,9],[-427,38,18,39,2.20,9],[-648,155,25,36,-1.40,9],[-734,-129,18,53,0.33,9],
  [299,-336,22,39,-1.14,14],[-26,-453,14,50,1.90,18],[-723,847,24,32,-0.53,9],[36,-196,22,30,1.96,9],[-187,61,16,32,-0.94,11],[466,-609,14,40,1.97,9],[-138,-6,17,32,-2.51,11],
  [-371,52,25,33,0.67,9],[-416,-227,11,70,-0.35,14],[-394,-241,10,22,1.22,14],[-22,-204,16,45,-2.83,9],[-1281,223,15,15,-1.08,9],[-1299,256,5,36,-1.08,9],[-422,-155,21,59,-2.46,9],
  [-303,-6,29,31,-2.48,10,"AzerEnerji JSC"],[-838,866,15,60,-0.55,9],[409,-581,15,36,1.97,9],[-1029,-102,16,35,0.25,14],[-1029,-79,10,16,1.82,14],[-1045,-108,11,15,0.25,14],[-302,-394,22,65,1.91,14],
  [756,-888,14,63,0.37,11],[735,-352,22,30,0.42,5],[-633,220,22,45,3.01,9],[-697,-109,18,45,-1.24,11],[268,-367,14,53,-1.13,14,"7 sayl\u0131 M\u0259kt\u0259b"],[270,-715,31,35,0.44,9],[-332,91,19,40,2.22,9],
  [-1265,65,24,32,-1.16,34],[-813,347,20,27,-0.01,14,"Residential Building of the "],[-320,-354,16,65,-1.26,9],[-300,-339,16,35,-1.26,9],[-694,-159,25,26,-1.26,8],[-718,-159,10,21,-1.26,8],[-572,-363,25,53,1.85,14],
  [694,-847,14,54,0.40,14],[-495,430,14,39,2.31,9],[40,-323,25,27,-1.24,9],[-185,-31,21,28,0.63,11],[-1367,728,24,26,-1.48,56],[-538,414,24,28,-2.50,8,"Two\u2011Storeyed Caravanserai / "],[315,-373,23,28,-2.72,18,"S\u0259bail Rayon \u0130cra Hakimiyy\u0259t"],
  [-968,88,18,31,0.13,11,"Palace of Happiness"],[-1101,713,20,24,-1.87,30],[363,-816,17,70,1.98,9],
// @end
];
const HEIGHTS = { 'Hilton': 95, 'Landmark-III': 62, 'House of Government': 46, 'Park Inn': 40, 'Four Seasons': 38, 'Deniz Mall': 34, 'Maiden Tower': 0, 'Baku City Circuit': 0, 'Crescent Hotel': 0 };
const STONE = ['House of Government', 'Philharmonic', 'Executive Power', 'Museum Centre', 'Palace', 'Caravanserai', 'Manuscripts', 'Academy', 'Constitu', 'Konstitusiya', 'Prezident', 'Nazir', 'Universit', 'Məktəb', 'Teatr', 'Four Seasons', 'Rotunda', 'Old Mill', 'Bath'];

// Caspian shore from OpenStreetMap's coastline; the bay is everything south-east of it
const SEA = [[-590, 1644], [-448, 1664], [-443, 1604], [-603, 1572], [-557, 1325], [-400, 1359], [-372, 1169], [-509, 1132], [-466, 728], [-336, 521], [60, 170], [774, -100], [981, -162], [1065, -254], [1145, -255], [1190, -200], [1436, -155], [1613, -43], [1734, -370], [2068, -454], [2415, -479], [3042, -610], [3700, -620], [3700, 3700], [-600, 3700]];
// Boulevard park (Seaside National Park)
const BOULEVARD = [[-655, 724], [-633, 682], [-610, 639], [-588, 599], [-557, 559], [-522, 529], [-484, 497], [-449, 461], [-411, 414], [-390, 363], [-384, 315], [-378, 289],
  [-304, 224], [-216, 154], [-134, 92], [-41, 38], [62, -6], [165, -49], [261, -90], [364, -135], [466, -179], [569, -221], [666, -262], [769, -306], [888, -355], [972, -387], [1019, -407],
  [1050, -275], [985, -148], [774, -86], [60, 184], [-330, 530], [-452, 730], [-495, 1132], [-560, 1132], [-560, 800]];
// Open square between Neftchilar Avenue and the Maiden Tower
const SQUARE = [[-405, 262], [-398, 300], [-405, 345], [-425, 400], [-455, 440], [-505, 445], [-535, 400], [-535, 330], [-500, 300], [-450, 268]];
// Highland Park hill under the Flame Towers
const HILL = (x, z) => 52 * Math.exp(-((x + 1420) * (x + 1420) + (z - 1050) * (z - 1050)) / (2 * 300 * 300));
const FLAMES = [[-1380, 1136, 182, 30], [-1469, 1050, 165, 30], [-1403, 973, 161, 29]];

export default {
  id: 'baku',
  sources: [
    { what: 'Building footprints, coastline and the positions of the Maiden Tower, Government House, the Flame Towers and the Crescent development', url: 'https://www.openstreetmap.org/#map=15/40.3660/49.8370' },
    { what: 'FIA media kit: lap loops round Government House, heads west to the Maiden Tower, climbs beside the medieval walls, then 2.2 km along Neftchilar Avenue; Flame Towers', url: 'https://www.fia.com/sites/default/files/media_kit_-_azgp_2026_0.pdf' },
    { what: 'Turns 8 to 10: city buildings on the right, Old City walls on the left; paddock in front of Government House', url: 'https://www.formula1.com/en/latest/article/why-we-love-the-azerbaijan-grand-prix.3QbWtTpFoebriMk1Kyu0j8' },
    { what: 'Maiden Tower: 29 m, beside the track; Turn 8 under eight metres wide between the walls', url: 'https://www.audif1.com/en/news/2026/azerbaijan-grand-prix-bakus-old-city' },
  ],
  config: {
    city: 1, skyline: 0.7, mountains: 0, trees: 0.12, kinds: ['broadleaf', 'broadleaf', 'conifer'], margin: 820,
    facades: { low: { stone: 0.8, stucco: 0.2 }, tall: { hotel: 0.6, glass: 0.4 }, tallAt: 44, roof: 0.1, flat: '#c9bfa8', rise: 0.13,
      tones: { stone: ['#d9c39a', '#cdb68c', '#e2d0aa', '#c2a67c', '#e8dcc0'], stucco: ['#e6d8bc', '#d8c8a8'], hotel: ['#e4dccb', '#d5d9dc'], glass: ['#7fa6cf', '#6fb3b0', '#b7c2cc', '#4f6072'] } },
    water: { mode: 'poly', points: [SEA], margin: 30, edge: 12, quay: true }, yachts: false,
    terrain: (x, z) => HILL(x, z),
    surface: (x, z, d) => {
      const g = Math.max(s01(HILL(x, z) / 22) * 0.85, inPoly(BOULEVARD, x, z) ? s01((d - 9) / 8) * (0.62 + 0.38 * s01((patches(x, z, 46) - 0.3) * 5)) : 0), pv = 0.88 + 0.24 * patches(x, z, 45);
      return { w: [1 - g, g, 0], t: [1.9 * pv * (1 - g) + 0.86 * g, 1.86 * pv * (1 - g) + 0.97 * g, 1.76 * pv * (1 - g) + 0.72 * g] };
    },
    fans: ['#0092bc', '#e4002b', '#00af66', '#ffffff'],
  },
  build(ctx) {
    exactClear(ctx);
    const { kit } = ctx, low = ctx.quality === 'low', hi = ctx.quality === 'high';
    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
    const isStone = n => n && STONE.some(q => n.includes(q));
    const SAND = ['#d9c39a', '#cdb68c', '#e2d0aa', '#c8ad82', '#e8dcc0'];

    // ---- Boulevard park (Seaside National Park)
    kit.reserve({ points: BOULEVARD }); kit.reserve({ points: SQUARE });
    kit.treesIn({ points: BOULEVARD, count: kit.q(120, 300, 560), kind: 'broadleaf' });
    kit.treesIn({ points: BOULEVARD, count: kit.q(16, 40, 80), kind: 'palm' });
    for (let sv = 4770; sv < 5820; sv += kit.q(36, 20, 13)) { const q = ctx.behindWall(sv, 'R', 6.5); kit.tree(q.x, q.z, 'broadleaf', 1.15); }

    // ---- City fabric: sandstone old town and oil-boom mansions, hotels and glass towers
    const built = fabric(ctx, heights(FABRIC, HEIGHTS), {
      keep: [0.3, 0.6, 1], skip: ['Maiden Tower', 'Baku City Circuit', 'Crescent Hotel', 'House of Government'],
      style: r => inPoly(SQUARE, r[0], r[1]) ? null : r[5] > 58 ? 'glass' : isStone(r[6]) || r[5] < 26 ? 'stone' : 'hotel',
      color: (r, st, rnd) => st === 'glass' ? ['#6f8fb0', '#7fa6cf', '#5f7890'][Math.floor(rnd * 3)] : st === 'stone' ? (r[6] === 'House of Government' ? '#dcc9a0' : SAND[Math.floor(rnd * SAND.length)]) : ['#e4dccb', '#d9cfba', '#d5d9dc'][Math.floor(rnd * 3)],
    });
    if (!low) nameOn(ctx, built, 'Hilton', 'Hilton', { h: 7, color: '#ffffff', bg: null, glow: false, crown: true });
    // Register corner-exact reserves for fabric blocks (addRect spine circles leave corners/crowns clipping wide blocks)
    for (const b of built) reserveRect(kit, b.x, b.z, b.w, b.d, b.rot, 7.5);

    // ---- Government House (House of Government): monumental Stalinist-Baroque sandstone palace behind the paddock
    // U-shaped wings open to the sea, double-height arched loggia colonnades, stepped central portico, 8 cupola/obelisk turrets
    {
      const R = 0.411, sn = Math.sin(R), cs = Math.cos(R);
      const at = (a, b) => [819 + a * cs + b * sn, -501 - a * sn + b * cs];
      const C = '#e0cea6', LIGHT = '#ecdec0', D = '#b9a37b', DARK = '#352e25';
      const wing = (a, b, w, d, h) => { const q = at(a, b); return kit.building({ x: q[0], z: q[1], w, d, h, rot: R, style: 'stone', color: C, roof: 'flat' }); };
      const back = wing(-0.7, -18.5, 105, 20, 38), wl = wing(-42.5, 15, 21, 48, 34), wr = wing(41, 15, 21, 48, 34);
      const tier = (a, b, w, d, y, h, col) => { const q = at(a, b); kit.box({ x: q[0], z: q[1], y, w, d, h, rot: R, color: col || C, topColor: D, reserve: false }); };
      // Stepped ziggurat central attic tiers
      tier(-0.7, -18.5, 62, 16, back.top, 7.2);
      tier(-0.7, -18.5, 32, 13.5, back.top + 7.2, 6.6, LIGHT);

      if (!low) {
        const y0 = back.y;
        // Grand projecting rusticated plinth & ceremonial entrance stairways facing the paddock/sea
        tier(-0.7, -7.2, 58, 4.4, y0, 4.2, '#ccb68d');
        for (let st = 0; st < 3; st++) tier(-0.7, -4.4 + st * 1.1, 34 + st * 3, 1.2, y0 + (2 - st) * 0.45, 0.5, LIGHT);
        // Projecting classical entablature cornices & stringcourses along all three wings
        tier(-0.7, -18.5, 107.2, 22.0, back.top - 1.1, 1.35, LIGHT);
        tier(-42.5, 15, 23.0, 49.8, wl.top - 1.0, 1.25, LIGHT);
        tier(41, 15, 23.0, 49.8, wr.top - 1.0, 1.25, LIGHT);
        tier(-0.7, -18.5, 63.6, 17.6, back.top + 6.8, 0.9, LIGHT);
        tier(-0.7, -18.5, 33.6, 15.0, back.top + 13.4, 0.95, LIGHT);

        // Grand arched loggia colonnade across the central front facade (2 levels of rhythmic stone arches & columns)
        for (let la = -30; la <= 30; la += 6.0) {
          const pc = at(la, -8.1);
          kit.cylinder({ x: pc[0], z: pc[1], y: y0 + 4.2, r: 0.62, rTop: 0.54, h: 17.5, sides: 8, color: LIGHT, reserve: false });
          if (la < 28) {
            const pa = at(la + 3.0, -8.35);
            kit.box({ x: pa[0], z: pa[1], y: y0 + 4.4, w: 4.4, d: 0.8, h: 14.2, rot: R, color: DARK, reserve: false });
            kit.arch({ x: pa[0], z: pa[1], y: y0 + 18.4, span: 4.8, rise: 2.3, thick: 0.65, depth: 1.1, rot: R, color: LIGHT });
          }
        }
        // Upper stepped central colonnade loggia on the 62m attic & 32m top crown
        for (let la = -24; la <= 24; la += 8.0) {
          const p1 = at(la, -10.3);
          kit.cylinder({ x: p1[0], z: p1[1], y: back.top, r: 0.48, rTop: 0.42, h: 6.8, sides: 8, color: LIGHT, reserve: false });
          if (la < 22) {
            const a1 = at(la + 4.0, -10.45);
            kit.arch({ x: a1[0], z: a1[1], y: back.top + 4.6, span: 6.4, rise: 2.0, thick: 0.55, depth: 0.9, rot: R, color: LIGHT });
            kit.box({ x: a1[0], z: a1[1], y: back.top + 0.3, w: 5.8, d: 0.6, h: 4.5, rot: R, color: DARK, reserve: false });
          }
        }
        for (let la = -12; la <= 12; la += 6.0) {
          const p2 = at(la, -11.55);
          kit.cylinder({ x: p2[0], z: p2[1], y: back.top + 7.2, r: 0.44, rTop: 0.38, h: 6.2, sides: 8, color: LIGHT, reserve: false });
        }
        // Flanking wing seaward colonnades & arched portals facing Neftchilar Avenue
        for (const wa of [-42.5, 41]) {
          for (const da of [-6.5, 0, 6.5]) {
            const p = at(wa + da, 39.3);
            kit.cylinder({ x: p[0], z: p[1], y: y0 + 2.0, r: 0.55, rTop: 0.48, h: 15.0, sides: 8, color: LIGHT, reserve: false });
          }
          const pa = at(wa, 39.2);
          kit.arch({ x: pa[0], z: pa[1], y: y0 + 16.8, span: 11.4, rise: 4.2, thick: 0.85, depth: 1.2, rot: R, color: LIGHT });
          kit.box({ x: pa[0], z: pa[1], y: y0 + 2.0, w: 10.6, d: 0.8, h: 15.2, rot: R, color: DARK, reserve: false });
        }
        // Rooftop stone balustrade parapets + tall ceremonial Azerbaijan flagpole at apex
        for (const [a0, a1, bb, yTop] of [[-46, 45, -8.3, back.top + 0.25], [-52, -33, 39.2, wl.top + 0.25], [31, 51, 39.2, wr.top + 0.25]]) {
          const q = at((a0 + a1) / 2, bb);
          kit.box({ x: q[0], z: q[1], y: yTop, w: a1 - a0, d: 0.6, h: 1.35, rot: R, color: LIGHT, reserve: false });
        }
        const fp = at(-0.7, -18.5);
        kit.cylinder({ x: fp[0], z: fp[1], y: back.top + 14.3, r: 0.28, rTop: 0.1, h: 15.5, sides: 8, color: '#dde2e8', mat: mMetal, reserve: false });
        roofPlant(kit, { x: at(-42.5, 15)[0], y: wl.top, z: at(-42.5, 15)[1], w: 17, d: 42, rot: R, parapet: false, plantColor: '#c4b494' });
        roofPlant(kit, { x: at(41, 15)[0], y: wr.top, z: at(41, 15)[1], w: 17, d: 42, rot: R, parapet: false, plantColor: '#c4b494' });
      }

      // 8 Articulated Corner & Pavilion Lantern Turrets (pilastered arcaded shaft + cornice collar + octagonal drum + fluted spire)
      for (const [a, b, top] of [[-48, -24, back.top], [46.5, -24, back.top], [-48, -11, back.top], [46.5, -11, back.top], [-42.5, 36, wl.top], [41, 36, wr.top], [-14, -18.5, back.top + 13.8], [12.6, -18.5, back.top + 13.8]]) {
        const q = at(a, b);
        kit.box({ x: q[0], z: q[1], y: top, w: 8.2, d: 8.2, h: 6.8, rot: R, color: C, topColor: D, reserve: false });
        if (!low) {
          kit.box({ x: q[0], z: q[1], y: top + 6.4, w: 9.2, d: 9.2, h: 0.85, rot: R, color: LIGHT, reserve: false });
          // Recessed arched turret belfry openings on front/back
          const pf = at(a, b + 4.15);
          kit.box({ x: pf[0], z: pf[1], y: top + 1.2, w: 3.6, d: 0.4, h: 4.2, rot: R, color: DARK, reserve: false });
          kit.cylinder({ x: q[0], z: q[1], y: top + 7.25, r: 3.5, rTop: 3.1, h: 2.6, sides: 8, color: LIGHT, reserve: false });
          kit.dome({ x: q[0], z: q[1], y: top + 9.8, r: 3.2, h: 3.4, sides: 8, rings: 4, color: D, reserve: false });
          kit.cylinder({ x: q[0], z: q[1], y: top + 13.0, r: 0.85, rTop: 0.12, h: 5.5, sides: 8, color: '#d8b664', mat: mMetal, reserve: false });
        } else {
          kit.cylinder({ x: q[0], z: q[1], y: top + 6.8, r: 3.4, rTop: 0.3, h: 9, sides: 4, color: D, reserve: false });
        }
      }
      kit.reserve({ points: [at(-56, -31), at(56, -31), at(56, 42), at(-56, 42)] });
      const gc = at(0, 5.5);
      reserveRect(kit, gc[0], gc[1], 112, 74, R, low ? 2.0 : 6.0);
    }

    // ---- Icherisheher Old Town inside the fortress walls
    {
      const OLD = []; for (let sv = 2540; sv <= 4680; sv += 40) { const q = ctx.behindWall(sv, 'L', 12); OLD.push([q.x, q.z]); }
      if (inPoly(OLD, -496, 357)) {
        kit.reserve({ points: OLD });
        const cell = kit.q(24, 18, 15); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (const q of OLD) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
        for (let x = x0; x < x1; x += cell) for (let z = z0; z < z1; z += cell) {
          const r1 = ctx.rng(), r2 = ctx.rng(), r3 = ctx.rng(), r4 = ctx.rng(), hx = x + (r1 - 0.5) * 4, hz = z + (r2 - 0.5) * 4, w = cell - 3 - r3 * 4, d = cell - 3 - r4 * 4;
          if (r3 + r4 > 1.7 || !inPoly(OLD, hx, hz) || inPoly(SQUARE, hx, hz) || kit.trackGap(hx, hz) < cell * 0.75 + 9) continue;
          if (built.some(b => Math.abs(b.x - hx) < (b.w + b.d) / 2 + cell * 0.5 && Math.abs(b.z - hz) < (b.w + b.d) / 2 + cell * 0.5)) continue;
          kit.building({ x: hx, z: hz, w, d, h: 6.5 + (r1 + r2) * 2.5, rot: 0.42 + (r3 > 0.8 ? 0.3 : 0), style: 'stone', color: SAND[Math.floor(r4 * SAND.length)], roof: 'flat' });
        }
      }
    }

    const stoneBlock = o => kit.box({ ...o, mat: 'ashlar' });
    const stoneDrum = o => kit.cylinder({ ...o, mat: 'ashlar' });
    // ---- Old City (Icherisheher) Fortress Walls: coursed sandstone, battered plinth, machicolation corbels,
    // crenellations, rhythmic buttresses, round watch-bastions with arrow slits, and monumental recessed arched gates
    {
      const s0 = (ctx.corner(7) || { s: 2512 }).s + 24, s1 = (ctx.corner(13) || { s: 3268 }).s - 30, step = 11;
      const STONEC = '#dcc08c', DARK = '#b69766', PLINTH = '#ad8f5e', SLIT = '#2a2219';
      const TONE = ['#e2c591', '#d7ba86', '#e7cc99', '#d6b980', '#dcbf8b', '#e8ce9a'];
      const H = 10, mer = kit.q(2, 4, 5);
      // Gate stretches along the fortress wall: Qosha Qala (Double Gates) near k=9 & upper fortress portal near k=34
      const GATE_KS = new Set([9, 34]);
      kit.reserveTrackside({ from: s0 - 60, to: s1, side: 'both' });
      let prev = null, k = 0;
      for (let s = s0; s <= s1; s += step, k++) {
        const p = ctx.behindWall(s, 'L', 3.4);
        if (prev) {
          const dx = p.x - prev.x, dz = p.z - prev.z, len = Math.hypot(dx, dz);
          if (len > 2 && len < step * 2.2) {
            const ux = dx / len, uz = dz / len, nx = -uz, nz = ux; // n points at the track
            const mx = (p.x + prev.x) / 2, mz = (p.z + prev.z) / 2, rot = Math.atan2(dx, dz);
            const yb = Math.min(ctx.groundY(p.x, p.z), ctx.groundY(prev.x, prev.z)) - 1;
            const isGate = !low && GATE_KS.has(k);

            // Core sandstone curtain wall + battered plinth base
            stoneBlock({ x: mx, z: mz, y: yb, w: 2.5, d: len + 0.6, h: H, rot, color: STONEC, topColor: DARK, reserve: false });
            if (!low) {
              stoneBlock({ x: mx + nx * 0.22, z: mz + nz * 0.22, y: yb, w: 2.9, d: len + 0.6, h: 2.0, rot, color: PLINTH, topColor: DARK, reserve: false, near: true });
              // Projecting continuous stone parapet walkway stringcourse & rhythmic machicolation corbel brackets
              stoneBlock({ x: mx + nx * 0.35, z: mz + nz * 0.35, y: yb + H - 0.75, w: 3.1, d: len + 0.5, h: 0.78, rot, color: '#e8cfa0', topColor: DARK, reserve: false, near: true });
              if (hi) {
                for (let cb = 0; cb < 4; cb++) {
                  const t = (cb + 0.5) / 4 - 0.5;
                  stoneBlock({ x: mx + dx * t + nx * 1.48, z: mz + dz * t + nz * 1.48, y: yb + H - 1.55, w: 0.55, d: 0.45, h: 0.85, rot, color: DARK, reserve: false, near: true });
                }
              }
            }

            // Crenellated stepped merlons + beveled stone caps along wall crown
            for (let q = 0; q < mer; q++) {
              const t = (q + 0.5) / mer - 0.5;
              const mxm = mx + dx * t + nx * 0.72, mzm = mz + dz * t + nz * 0.72;
              stoneBlock({ x: mxm, z: mzm, y: yb + H, w: 1.35, d: len / mer * 0.58, h: 1.65, rot, color: TONE[(k + q) % TONE.length], topColor: DARK, reserve: false, near: !low });
              if (hi) stoneBlock({ x: mxm, z: mzm, y: yb + H + 1.65, w: 1.5, d: len / mer * 0.64, h: 0.22, rot, color: '#efe0bc', reserve: false, near: true });
            }

            // Projecting sandstone buttress piers between round bastions (strictly clear behind wall)
            if (!low && !isGate && k % 2 === 0 && k % 5 !== 2 && k % 5 !== 3) {
              const bx = mx + nx * 1.18, bz = mz + nz * 1.18;
              if (kit.trackGap(bx, bz) >= 1.6) {
                stoneBlock({ x: bx, z: bz, y: yb, w: 1.4, d: 2.1, h: H - 0.9, rot, color: '#d4b57e', topColor: DARK, reserve: false, near: true });
                stoneBlock({ x: bx + nx * 0.22, z: bz + nz * 0.22, y: yb, w: 1.6, d: 2.35, h: 3.4, rot, color: PLINTH, topColor: DARK, reserve: false, near: true });
              }
            }

            // Monumental Recessed Arched Fortress Gate (Qosha Qala Double Gates / historic archway portal)
            if (isGate) {
              const gx = mx + nx * 0.55, gz = mz + nz * 0.55;
              const gateRot = Math.atan2(nx, nz); // arch stands across wall face, facing track!
              // Flanking taller fortified gatehouse pylons with crenellated crowns
              for (const sd of [-1, 1]) {
                const px = gx + ux * sd * 3.8, pz = gz + uz * sd * 3.8;
                stoneBlock({ x: px, z: pz, y: yb, w: 3.0, d: 3.6, h: H + 3.2, rot, color: '#e4c994', topColor: DARK, reserve: false, near: true });
                stoneBlock({ x: px, z: pz, y: yb + H + 2.8, w: 3.4, d: 4.0, h: 0.65, rot, color: '#f0dab0', reserve: false, near: true });
                stoneBlock({ x: px + nx * 0.7, z: pz + nz * 0.7, y: yb + H + 3.45, w: 1.4, d: 2.2, h: 1.45, rot, color: '#e4c994', reserve: false, near: true });
              }
              // Recessed dark gateway alcove & heavy studded dark-timber fortress doors
              kit.box({ x: gx + nx * 0.65, z: gz + nz * 0.65, y: yb, w: 1.0, d: 5.0, h: 6.2, rot, color: SLIT, reserve: false, near: true });
              kit.box({ x: gx + nx * 0.92, z: gz + nz * 0.92, y: yb + 0.2, w: 0.35, d: 4.2, h: 4.9, rot, color: '#4c321e', reserve: false, near: true });
              // Sculpted pointed-style stone archivolt framing the gate opening + ornamental frieze band above
              kit.arch({ x: gx + nx * 0.95, z: gz + nz * 0.95, y: yb + 4.6, span: 5.4, rise: 3.0, thick: 0.95, depth: 1.35, rot: gateRot, color: '#eed7a8', near: true });
              stoneBlock({ x: gx + nx * 0.65, z: gz + nz * 0.65, y: yb + H + 0.1, w: 2.9, d: 9.2, h: 2.2, rot, color: '#e8cea0', topColor: DARK, reserve: false, near: true });
              stoneBlock({ x: gx + nx * 1.15, z: gz + nz * 1.15, y: yb + 8.3, w: 0.45, d: 6.6, h: 0.85, rot, color: '#c4a46c', reserve: false, near: true });
            }
          }
        }

        // Flanking semicircular/round sandstone watch-bastions every ~55 m with arrow slits, corbelled parapet & crenellations
        if (k % 5 === 2) {
          const q = ctx.behindWall(s, 'L', 5.8), yq = ctx.groundY(q.x, q.z) - 1, n = kit.q(12, 24, 36);
          stoneDrum({ x: q.x, z: q.z, y: yq, r: 5.0, rTop: 4.65, h: 2.6, color: PLINTH, sides: n, reserve: false });
          stoneDrum({ x: q.x, z: q.z, y: yq, r: 4.6, h: 13.2, color: '#d9bd89', capColor: DARK, sides: n, reserve: false });
          if (!low) {
            // Projecting overhanging machicolation cornice ring & vertical dark arrow-slit loopholes
            stoneDrum({ x: q.x, z: q.z, y: yq + 12.2, r: 4.95, rTop: 5.05, h: 1.0, sides: n, color: '#e7ce9e', reserve: false, near: true });
            for (let m = 0; m < 8; m++) {
              const a = m / 8 * Math.PI * 2;
              stoneBlock({ x: q.x + Math.cos(a) * 4.5, z: q.z + Math.sin(a) * 4.5, y: yq + 13.2, w: 1.9, d: 1.05, h: 1.65, rot: Math.PI / 2 - a, color: STONEC, topColor: DARK, reserve: false, near: true });
              if (m % 2 === 0) {
                kit.box({ x: q.x + Math.cos(a) * 4.68, z: q.z + Math.sin(a) * 4.68, y: yq + 6.4, w: 0.36, d: 0.25, h: 2.3, rot: Math.PI / 2 - a, color: SLIT, reserve: false, near: true });
              }
            }
          }
        }
        prev = p;
      }
    }

    // ---- Maiden Tower (Qiz Qalasi): 29.5 m iconic UNESCO stone drum with alternating projecting horizontal rib bands,
    // helical slit apertures, crenellated stone crown parapet, and smoothly tapered ribbed seaward buttress fin
    {
      const x = -496, z = 357, y = ctx.groundY(x, z) - 1, n = kit.q(16, 24, 32);
      const LT = '#c7ae82', MID = '#b79d70', DK = '#9e855c', RIM = '#d8c298';
      const BR = 1.255, bx = Math.sin(BR), bz = Math.cos(BR); // buttress heading toward Caspian Sea

      // Stepped battered stone plinth base & circular plaza ring
      stoneDrum({ x, z, y, r: 9.1, rTop: 8.65, h: 2.8, color: DK, sides: n, reserve: false });
      stoneDrum({ x, z, y, r: 8.25, h: 29.5, color: LT, capColor: '#8d7856', sides: n });
      // Reserve full Maiden Tower drum + seaward buttress fin (18.8m) so scatter crowns never clip the UNESCO tower
      kit.reserve({ x, z, r: low ? 21 : 25 });

      if (!low) {
        // Paved circular plaza stone ring surrounding the Maiden Tower
        kit.decal({ points: Array.from({ length: 18 }, (_, i) => [x + Math.cos(i / 18 * Math.PI * 2) * 24, z + Math.sin(i / 18 * Math.PI * 2) * 24]), color: '#d8ccb0', lift: 0.08 });
        // Signature Qiz Qalasi alternating projecting & recessed horizontal masonry rib bands wrapping the full drum!
        const nBands = hi ? 15 : 11, bStep = 26.2 / nBands;
        for (let q = 0; q < nBands; q++) {
          const by = y + 2.8 + q * bStep;
          const proj = q >= 3 ? 8.62 : 8.42; // bold deeper rib projection on the iconic upper tiers
          stoneDrum({ x, z, y: by, r: proj, rTop: proj - 0.06, h: bStep * 0.56, color: q % 2 ? RIM : MID, sides: n, cap: false, reserve: false });
          stoneDrum({ x, z, y: by + bStep * 0.56, r: 8.32, rTop: 8.32, h: bStep * 0.14, color: '#7c6745', sides: n, cap: false, reserve: false });
        }
        // Helical recessed arrow-slit window embrasures & arched ground entrance portal
        for (let w = 0; w < 6; w++) {
          const a = -0.7 + w * 0.95, wy = y + 6.5 + w * 3.4;
          kit.box({ x: x + Math.cos(a) * 8.55, z: z + Math.sin(a) * 8.55, y: wy, w: 0.65, d: 0.45, h: 1.85, rot: Math.PI / 2 - a, color: '#261e16', reserve: false });
        }
        // Entrance portal facing the open square
        const epX = x - bx * 8.4, epZ = z - bz * 8.4;
        kit.box({ x: epX, z: epZ, y: y + 0.4, w: 2.6, d: 1.4, h: 3.6, rot: BR, color: '#2c2319', reserve: false });
        kit.arch({ x: epX - bx * 0.3, z: epZ - bz * 0.3, y: y + 3.8, span: 2.9, rise: 1.4, thick: 0.55, depth: 1.2, rot: BR, color: RIM });

        // Machicolated stone crown cornice, crenellated observation parapet & inner stair bulkhead
        stoneDrum({ x, z, y: y + 29.0, r: 8.75, rTop: 8.95, h: 0.95, color: RIM, capColor: '#8d7856', sides: n, reserve: false });
        const nMer = hi ? 16 : 12;
        for (let m = 0; m < nMer; m++) {
          const a = (m / nMer) * Math.PI * 2;
          stoneBlock({ x: x + Math.cos(a) * 8.45, z: z + Math.sin(a) * 8.45, y: y + 29.9, w: 1.75, d: 0.85, h: 1.35, rot: Math.PI / 2 - a, color: LT, topColor: DK, reserve: false });
        }
        stoneBlock({ x: x - 1.5, z: z - 1.2, y: y + 29.6, w: 3.4, d: 3.4, h: 2.2, rot: BR, color: MID, topColor: DK, reserve: false });

        // Smoothly tapered curved seaward buttress fin with matching horizontal projecting stone rib bands!
        const segs = [
          [10.2, 5.4, 4.8, 28.4, LT],
          [13.8, 4.9, 4.6, 26.8, MID],
          [16.8, 4.3, 3.6, 24.4, LT],
          [18.8, 3.5, 2.6, 21.2, DK],
        ];
        for (const [dist, bw, bd, bh, col] of segs) {
          const sx = x + bx * dist, sz = z + bz * dist;
          stoneBlock({ x: sx, z: sz, y, w: bw, d: bd, h: bh, rot: BR, color: col, topColor: '#8d7856', reserve: false });
          // Horizontal masonry rib courses wrapping the buttress flank
          for (let ry = 4.0; ry < bh - 1.5; ry += 2.6) {
            stoneBlock({ x: sx, z: sz, y: y + ry, w: bw + 0.42, d: bd + 0.16, h: 1.05, rot: BR, color: RIM, reserve: false });
          }
        }
      } else {
        // Low-tier lean Maiden Tower (keeps low tris below baseline!)
        stoneDrum({ x, z, y: y + 29.5, r: 8.5, h: 1.1, color: DK, capColor: '#8f7a58', sides: n, reserve: false });
        stoneBlock({ x: x + bx * 12.2, z: z + bz * 12.2, y, w: 4.6, d: 12.6, h: 27, rot: BR, color: '#bca379', topColor: DK, reserve: false });
        stoneBlock({ x: x + bx * 17.6, z: z + bz * 17.6, y, w: 4.9, d: 2.4, h: 22, rot: BR, color: DK, topColor: DK, reserve: false });
      }
      for (const [a, b] of [[-452, 300], [-440, 330], [-446, 392], [-470, 425], [-520, 418], [-524, 330]]) kit.tree(a, b, 'broadleaf', 0.9);
    }

    // ---- Flame Towers on Highland Park: three sculpted glass flames with terraced podium base,
    // curved structural gunmetal exo-ribs, horizontal floor spandrels, and iconic layered glowing LED flame curtains!
    {
      const cx = -1417, cz = 1053;
      const N = kit.q(8, 14, 18), M = kit.q(8, 14, 18);

      // Highland Park terraced sandstone-and-glass connecting podium beneath all three towers
      if (!low) {
        const py0 = ctx.groundY(cx, cz) - 10;
        kit.reserve({ x: cx, z: cz, r: 109 });
        kit.cylinder({ x: cx, z: cz, y: py0, r: 102, rTop: 96, h: 14, sides: 12, color: '#cbbba0', topColor: '#dfd4bc', reserve: false });
        kit.cylinder({ x: cx, z: cz, y: py0 + 13.8, r: 88, rTop: 86, h: 6.5, sides: 12, color: '#2b4560', mat: mGlass, reserve: false });
        kit.cylinder({ x: cx, z: cz, y: py0 + 20.1, r: 90, rTop: 90, h: 1.2, sides: 12, color: '#e6dcc6', reserve: false });
      }

      FLAMES.forEach(([x, z, H, R], f) => {
        const y0 = ctx.groundY(x, z) - 2;
        const l = Math.hypot(cx - x, cz - z) || 1;
        const ux = (cx - x) / l, uz = (cz - z) / l; // leans inward toward common centre

        // Exact parametric point on Flame Tower shell: t in [0..1] height, ang in [0..2PI] azimuth, pad = radial offset
        const flamePt = (t, ang, pad = 0) => {
          const sc = t < 0.3 ? 0.84 + 0.16 * Math.sin(Math.PI / 2 * t / 0.3) : Math.pow(Math.cos(Math.PI / 2 * (t - 0.3) / 0.7), 0.78);
          const off = R * 1.05 * Math.pow(t, 2.25);
          const side = R * 0.30 * Math.pow(t, 3.0) * (f === 1 ? -1 : 1);
          const ra = Math.max(0.35, R * 0.80 * sc) + pad;
          const rb = Math.max(0.35, R * 1.22 * sc) + pad;
          const ca = Math.cos(ang) * ra, sa = Math.sin(ang) * rb;
          return [x + ux * (off + ca) - uz * (side + sa), y0 + H * t, z + uz * (off + ca) + ux * (side + sa)];
        };

        // 1) Deep reflective steel-blue glazed curtain-wall shell
        let prev = null;
        for (let m = 0; m <= M; m++) {
          const t = m / M, cur = [];
          for (let i = 0; i <= N; i++) cur.push(flamePt(t, (i / N) * Math.PI * 2, 0));
          if (prev) {
            const band = m % 2 ? 0.05 : -0.02;
            const cTop = low
              ? [0.14 + 0.22 * t, 0.26 + 0.32 * t, 0.44 + 0.34 * t]
              : [0.11 + 0.18 * t + band, 0.22 + 0.28 * t + band, 0.38 + 0.32 * t + band];
            kit.ribbon({ a: prev, b: cur, color: cTop, under: [0.09, 0.17, 0.28], mat: mGlass, lit: !low ? 0.45 : true });
          }
          prev = cur;
        }

        if (!low) {
          // 2) Sweeping dark-gunmetal vertical structural exo-ribs tracing the curving flame spine & fins
          const nRibs = hi ? 8 : 6;
          for (let r = 0; r < nRibs; r++) {
            const ang = (r / nRibs) * Math.PI * 2;
            const thick = (r === 0 || r === nRibs / 2) ? 1.55 : 1.05; // bolder primary spine ribs
            let pPrev = flamePt(0, ang, 0.45);
            for (let m = 1; m <= M; m++) {
              const pCur = flamePt(m / M, ang, 0.45);
              kit.beam({ from: pPrev, to: pCur, thick, color: '#1b2430', mat: mMetal });
              pPrev = pCur;
            }
          }
          // 3) Horizontal structural floorplate spandrel rings giving unmistakable skyscraper scale
          const nFloors = hi ? 10 : 7;
          for (let fl = 1; fl < nFloors; fl++) {
            const t = fl / nFloors;
            const rStep = hi ? 14 : 10;
            let pPrev = flamePt(t, 0, 0.38);
            for (let i = 1; i <= rStep; i++) {
              const pCur = flamePt(t, (i / rStep) * Math.PI * 2, 0.38);
              kit.beam({ from: pPrev, to: pCur, thick: 0.72, color: '#273647', mat: mMetal });
              pPrev = pCur;
            }
          }
          // 4) Iconic Baku Layered Glowing LED Flame Curtain!
          // Sweeping crimson-orange outer tongue + amber-gold mid core + incandescent gold-yellow inner lick
          // Placed on BOTH broad flanks (city/track-facing sides) so it blazes across Chase, TV, Heli & Closeup2!
          const ledLayers = [
            { t0: 0.06, t1: 0.90, halfW: 0.88, pad: 0.65, col: '#ff4614', under: '#d9320a', phase: 0.0 },
            { t0: 0.09, t1: 0.76, halfW: 0.56, pad: 0.92, col: '#ff961c', under: '#e07a10', phase: 0.14 },
            { t0: 0.13, t1: 0.56, halfW: 0.30, pad: 1.15, col: '#ffe066', under: '#f0c43c', phase: -0.1 },
          ];
          const flanks = [Math.PI * 0.52, Math.PI * 1.48]; // broad flat flame faces toward Baku city & bay
          for (const baseAng of flanks) {
            for (const L of ledLayers) {
              const steps = hi ? 12 : 8;
              const sideA = [], sideB = [];
              for (let s = 0; s <= steps; s++) {
                const u = s / steps;
                const t = L.t0 + (L.t1 - L.t0) * u;
                // Sculpted flame tongue width: broad bellied base tapering smoothly into waving flickering tip!
                const env = Math.sin(u * Math.PI) * (1.15 - 0.55 * u);
                const wave = 0.14 * Math.sin(u * Math.PI * 2.5 + f * 1.3 + L.phase);
                const wAng = Math.max(0.03, L.halfW * env);
                sideA.push(flamePt(t, baseAng + wave - wAng, L.pad));
                sideB.push(flamePt(t, baseAng + wave + wAng, L.pad));
              }
              kit.ribbon({ a: sideA, b: sideB, color: L.col, under: L.under, mat: 'emis' });
            }
          }
          // Subtle Caspian azure base wave LED ribbon on tower 0 echoing Baku's animated fire-and-water show
          if (f === 0) {
            const wA = [], wB = [];
            for (let i = 0; i <= 12; i++) {
              const a = (i / 12) * Math.PI * 2;
              const tWave = 0.08 + 0.03 * Math.sin(a * 3);
              wA.push(flamePt(tWave, a, 0.78));
              wB.push(flamePt(tWave + 0.06, a, 0.78));
            }
            kit.ribbon({ a: wA, b: wB, color: '#24a4f8', under: '#167cc8', mat: 'emis' });
          }
        }
        kit.reserve({ x, z, r: R + 6 });
      });
    }

    // ---- Crescent Hotel in Baku Bay: waterfront artificial-island podium + multi-story sculpted glazed arch
    // with projecting horizontal floorplate slabs, radial structural mullion fins, silver arch rims & soffit accent
    {
      const cx = 1312, cz = -273, rot = -0.34, span = 152, rise = 152, th = 26, dp = 30;
      const y0 = ctx.groundY(cx, cz) - 2;
      const { pt } = localFrame(cx, y0, cz, rot);

      // Core reflective glazed crescent atrium body
      kit.reserve({ x: cx, z: cz, r: low ? 92 : 112 });
      kit.arch({ x: cx, z: cz, y: y0, span, rise, thick: th, depth: dp, rot, segs: kit.q(10, 18, 26), color: '#5c8ab6', mat: mGlass, lit: !low ? 0.55 : 0 });

      if (!low) {
        // Sculpted artificial-island marine podium & glazed seafront base linking both legs of the arch
        kit.cylinder({ x: cx, z: cz, y: y0 - 2, r: span * 0.68, rTop: span * 0.66, h: 7.5, sides: 20, color: '#d4ccbc', topColor: '#e2dcd0', reserve: false });
        kit.box({ x: cx, z: cz, y: y0 + 5.4, w: span + th + 18, d: dp + 22, h: 5.2, rot, color: '#284560', mat: mGlass, reserve: false });
        kit.box({ x: cx, z: cz, y: y0 + 10.6, w: span + th + 21, d: dp + 25, h: 1.0, rot, color: '#e6ecf2', mat: mMetal, reserve: false });

        // Crisp silver-white metallic outer extrados & inner intrados arch rim flanges
        kit.arch({ x: cx, z: cz, y: y0, span: span + th + 1.4, rise: rise + th * 0.5 + 0.7, thick: 2.2, depth: dp + 2.4, rot, segs: hi ? 28 : 18, color: '#e2e8ef', mat: mMetal });
        kit.arch({ x: cx, z: cz, y: y0, span: span - th - 1.4, rise: rise - th * 0.5 - 0.7, thick: 2.2, depth: dp + 2.4, rot, segs: hi ? 28 : 18, color: '#d5dde6', mat: mMetal });
        // Warm golden architectural night accent lining the soaring inner arch soffit
        kit.arch({ x: cx, z: cz, y: y0, span: span - th - 2.6, rise: rise - th * 0.5 - 1.3, thick: 0.9, depth: 3.6, rot, segs: hi ? 24 : 16, color: '#ffc96e', mat: 'emis' });

        // Horizontal stepped multi-story floorplate spandrel decks matching exact ellipse (rx = span/2 ± th/2, ry = rise ± th/2)
        const nFl = hi ? 16 : 11;
        const rxIn = span * 0.5 - th * 0.5, rxOut = span * 0.5 + th * 0.5;
        const ryIn = rise - th * 0.5, ryOut = rise + th * 0.5;
        for (let fl = 1; fl <= nFl; fl++) {
          const fy = 12 + (fl / (nFl + 1)) * (ryOut - 15);
          const xOut = rxOut * Math.sqrt(Math.max(0, 1 - (fy / ryOut) * (fy / ryOut)));
          if (fy < ryIn - 2.0) {
            // Separate left & right curved leg floorplates staying strictly inside the arch legs
            const xIn = rxIn * Math.sqrt(Math.max(0, 1 - (fy / ryIn) * (fy / ryIn)));
            const lw = Math.max(4, xOut - xIn) + 1.2, lx = (xIn + xOut) * 0.5;
            for (const sx of [-1, 1]) {
              const p = pt(sx * lx, fy, 0);
              kit.box({ x: p[0], y: p[1], z: p[2], w: lw, d: dp + 1.8, h: 1.05, rot, color: '#e5ebf2', mat: mMetal, reserve: false });
            }
          } else if (xOut > 6) {
            // Spanning sky-arch crown floorplates joining both halves strictly inside the solid top crown
            const p = pt(0, fy, 0);
            kit.box({ x: p[0], y: p[1], z: p[2], w: xOut * 2 + 1.2, d: dp + 1.8, h: 1.05, rot, color: '#e5ebf2', mat: mMetal, reserve: false });
          }
        }

        // Radial structural mullion fins following the exact elliptical arch profile on both facades
        const nRad = hi ? 17 : 11;
        for (let i = 1; i < nRad; i++) {
          const a = (i / nRad) * Math.PI;
          const ca = Math.cos(a), sa = Math.sin(a);
          for (const sz of [-1, 1]) {
            const p0 = pt(ca * (rxIn - 0.5), sa * (ryIn - 0.5), sz * (dp * 0.5 + 0.65));
            const p1 = pt(ca * (rxOut + 0.5), sa * (ryOut + 0.5), sz * (dp * 0.5 + 0.65));
            kit.beam({ from: p0, to: p1, thick: 1.05, color: '#dce4ec', mat: mMetal });
          }
        }
      }
    }

    // Boulevard trees carrying on along the shore to the south-west
    for (const [a, b] of [[[-470, 760], [-390, 1150]], [[-400, 1180], [-560, 1320]]]) kit.treeLine({ from: a, to: b, kind: 'broadleaf', spacing: kit.q(40, 22, 14) });
  },
};
