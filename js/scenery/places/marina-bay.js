// Marina Bay Street Circuit, Singapore. What makes it Singapore: the Singapore Flyer over the pit straight, the bay with
// Marina Bay Sands and its SkyPark across the water, the Esplanade shells, the Padang with the old City Hall and Supreme
// Court dome, St Andrew's Cathedral, the 226 m Swissotel tower, the Fullerton Hotel and the steel Anderson Bridge, the
// bank towers of Raffles Place and the East Coast Parkway viaduct that crosses above the track. Footprints and heights
// are OpenStreetMap's, projected with the circuit's own georeference. Owner: f1_places_artist_b.
import { fabric, nameOn, elevated, stripPoly, fitRadius, heights, s01, exactClear } from './b-common.js';
import { observationWheel, geodesicDome, towerCrown, localFrame, matOf } from '../landmark-kit.js';
import { lancets } from '../landmark-facades.js';

// x, z, across, along, heading, height, name
const FABRIC = [
// @gen --dist 700 --min 300 --max 330 --skip w51761904,w230082125,w116801004,w172307471,w172307472,w97582570,w256163012,w1492514975,w49890775,w172474137 --emit
  [-84,-314,149,178,-0.52,28],[-113,-60,114,210,-2.17,11],[-5,-76,35,80,-2.17,11],[199,-150,50,70,0.57,18,"Millenia Walk"],[171,-304,30,70,0.57,18,"Millenia Walk"],[186,-239,35,45,0.57,18,"Millenia Walk"],[257,-127,30,45,2.14,18,"Millenia Walk"],
  [-522,-359,151,153,-0.63,18,"Raffles City Shopping Centre"],[300,799,29,234,-0.44,207,"SkyPark"],[347,659,24,50,-0.44,207,"SkyPark"],[231,915,34,35,-0.44,207,"SkyPark"],[319,802,10,104,-0.44,207,"SkyPark"],[-84,-314,149,178,-0.52,10,"Suntec Singapore Convention "],[238,-9,55,94,1.18,14],
  [113,-18,35,64,1.18,14],[143,-46,30,40,1.18,14],[-145,-95,78,129,-2.11,18,"Parkroyal Collection Marina "],[-692,826,41,60,-0.30,18,"Ocean Financial Centre"],[-664,848,25,25,-1.87,18,"Ocean Financial Centre"],[-693,865,15,30,-1.87,18,"Ocean Financial Centre"],[-654,814,15,25,-1.87,18,"Ocean Financial Centre"],
  [-517,-291,44,45,-2.98,226,"Swiss\u00f4tel The Stamford"],[-241,-152,30,135,2.77,40,"One Raffles Link"],[-270,-134,10,60,2.77,40,"One Raffles Link"],[-234,-123,5,105,2.77,40,"One Raffles Link"],[-709,8,63,130,2.62,25,"Old City Hall"],[55,813,20,321,-0.57,15,"The Shoppes at Marina Bay Sa"],[173,585,15,140,-0.57,15,"The Shoppes at Marina Bay Sa"],
  [80,-160,50,90,2.62,18],[61,-192,15,65,2.62,18],[81,-184,30,50,1.78,18],[74,-205,15,25,1.78,18],[-555,497,59,61,-2.02,18,"The Fullerton Hotel"],[-553,452,25,36,-2.02,18,"The Fullerton Hotel"],[-557,543,25,36,-2.02,18,"The Fullerton Hotel"],
  [81,-184,30,50,1.78,18],[74,-205,15,25,1.78,18],[-709,8,63,130,2.62,14],[-403,1249,155,159,-2.11,18,"Marina Bay Financial Centre"],[260,-218,41,42,1.09,223,"Millenia Tower"],[-421,-778,91,96,-2.21,90,"National Library"],[-318,145,58,90,1.96,35,"Esplanade Concert Hall"],
  [590,153,82,95,-0.57,14],[591,154,91,104,-0.57,7],[235,16,18,105,1.04,140],[36,3,71,75,-0.53,18,"Mandarin Oriental Hotel"],[254,-462,39,126,0.57,20,"Suntec City"],[276,-488,25,66,0.57,20,"Suntec City"],[213,-541,25,50,0.57,20,"Suntec City"],
  [-760,103,65,80,-0.52,25,"Old Supreme Court"],[55,936,106,221,-0.69,25],[-892,763,45,61,0.52,280],[-823,33,76,114,-0.51,18,"Supreme Court of Singapore"],[75,-165,61,89,-0.52,18],[258,-306,40,62,-2.08,158,"Centennial Tower"],[237,613,84,105,2.75,25],
  [268,675,20,65,2.75,25],[187,604,15,75,2.75,25],[590,138,55,61,1.00,21],[557,161,20,41,1.00,21],[621,155,10,40,-0.57,21],[-451,-369,31,35,0.98,88,"Fairmont Singapore"],[-498,-401,30,31,2.55,88,"Fairmont Singapore"],
  [245,-135,35,71,1.69,17],[201,-200,10,106,0.12,17],[222,-160,20,20,1.69,17],[166,758,115,142,2.52,25],[-669,848,34,64,2.05,18],[-889,994,54,59,-0.56,242],[-34,-42,68,94,-2.10,14],
  [754,693,69,95,-1.77,30,"Flower Dome"],[696,661,30,40,-0.20,30,"Flower Dome"],[812,707,25,35,-0.20,30,"Flower Dome"],[106,43,66,80,-2.09,14],[-768,-53,73,76,2.62,25,"The Adelphi"],[-688,1065,67,158,2.56,18,"One Raffles Quay"],[-585,-583,46,116,0.82,18,"Carlton Hotel Singapore"],
  [-627,-579,15,61,0.82,18,"Carlton Hotel Singapore"],[-591,-647,20,41,2.40,18,"Carlton Hotel Singapore"],[-685,576,28,58,3.04,174],[20,-186,65,76,1.04,11],[237,613,84,105,2.75,13],[268,675,20,65,2.75,13],[187,604,15,75,2.75,13],
  [-815,17,57,82,2.63,18],[201,-441,46,46,2.61,154,"Suntec Tower 4"],[-2,-429,59,60,2.62,72],[55,936,106,221,-0.69,10],[-775,-261,54,76,1.01,55,"Capitol Singapore"],[-127,-70,39,57,-0.52,18],[-425,1176,50,55,-0.35,245,"Marina Bay Financial Centre "],
  [-452,548,29,170,2.79,12,"One Fullerton"],[-661,1028,40,57,2.12,245,"One Raffles Quay North Tower"],[-672,668,40,41,-0.91,190,"Singapore Land Tower"],[-128,-70,41,57,-0.52,18],[-1023,752,44,55,-2.41,98],[-1011,801,35,53,-0.83,98],[-564,-390,38,39,-1.40,158,"Raffles City Tower"],
  [-872,-219,76,80,-2.07,18,"Grand Park City Hall"],[181,-508,45,46,-2.09,18,"Suntec Tower 3"],[-127,-69,43,56,-0.52,18],[-721,262,57,68,-0.61,15,"Victoria Theatre and Concert"],[-377,1226,74,101,2.60,19],[-472,1279,35,84,1.03,19],[-442,1220,35,44,1.03,19],
  [-574,500,36,88,-3.12,30],[-831,-334,56,68,-2.04,72,"Pullman Singapore HIll Stree"],[-719,375,15,89,0.78,15,"Asian Civilisations Museum"],[-736,393,25,39,0.78,15,"Asian Civilisations Museum"],[-769,346,15,54,0.78,15,"Asian Civilisations Museum"],[-127,-70,45,56,-0.52,18],[-108,-106,18,93,-2.09,80],
  [201,-441,43,43,1.04,150],[-919,-85,65,111,1.06,10,"Funan"],[-841,-86,15,74,2.63,10,"Funan"],[-883,985,51,73,2.57,138,"CapitaGreen"],[-920,-85,64,110,1.06,11],[-848,-75,15,49,2.63,11],[-666,-887,80,101,-0.70,55,"Waterloo Centre"],
  [201,-439,27,56,-1.32,181],[166,758,115,142,2.52,10],[-439,-567,45,80,2.50,22,"Raffles Arcade"],[-500,-518,25,60,2.50,22,"Raffles Arcade"],[-388,-573,20,50,2.50,22,"Raffles Arcade"],[-127,-69,48,56,-0.52,18],[-903,-73,60,70,1.05,21],
  [-841,-86,15,75,-0.52,21],[-75,7,56,76,-2.10,14],[75,-206,31,33,-1.33,18],[0,-747,58,63,2.37,104],[35,-4,62,65,-0.53,18],[-1274,186,50,105,2.45,18,"Clarke Quay Central"],[-1319,181,25,55,2.45,18,"Clarke Quay Central"],
  [-1215,147,30,40,-2.26,18,"Clarke Quay Central"],[-814,15,60,60,1.43,18],[-940,828,43,58,-2.46,172,"Samsung"],[-127,-70,52,55,-0.52,18],[-804,842,40,99,3.07,18,"Republic Plaza"],[-775,861,20,64,3.07,18,"Republic Plaza"],[-839,807,35,35,-1.64,18,"Republic Plaza"],
  [-599,937,41,56,-2.14,163,"NTUC Centre"],[181,-508,41,42,1.05,150],[-1074,186,52,114,0.88,18,"The Riverwalk"],[-796,861,37,38,2.34,18],[-169,-125,56,66,-2.08,18],[181,-508,25,57,-1.34,181],[-941,-23,32,113,-2.13,43],
  [-598,936,38,56,1.00,163],[-494,-684,81,111,0.89,20,"Bras Basah Complex"],[-126,-77,40,49,-0.52,18],[-140,-49,15,25,-2.09,18],[-99,-75,10,24,-0.52,18],[88,-309,49,86,1.52,18,"Conrad Centennial"],[67,-593,70,70,1.04,20,"Suntec City"],
  [132,-590,35,40,-0.53,20,"Suntec City"],[42,-561,10,60,1.04,20,"Suntec City"],[231,15,25,25,1.81,16],[249,-10,15,20,1.81,16],[224,37,15,20,1.81,16],[203,24,10,25,1.81,16],[63,19,10,75,2.61,76],
  [16,29,10,62,-2.10,76],[-1263,188,60,115,2.45,13,"Clarke Quay Central"],[-1317,182,30,55,2.45,13,"Clarke Quay Central"],[3,-943,41,53,-1.59,18],[-33,-954,19,21,-0.02,18],[-807,669,40,75,-1.66,18,"One Raffles Place"],[-775,732,30,80,3.06,18,"One Raffles Place"],
  [-796,713,15,45,3.06,18,"One Raffles Place"],[-679,729,28,57,1.49,152,"Chevron House"],[-988,78,50,100,-2.13,18,"High Street Centre"],[4,-519,29,106,2.72,20,"Suntec City"],[-45,-409,15,39,-1.99,20,"Suntec City"],[-22,-503,5,86,2.72,20,"Suntec City"],[-125,-79,44,45,-2.09,18],
  [-138,-53,15,30,-2.09,18],[-97,-74,10,24,-0.52,18],[56,12,10,60,2.61,73],[21,20,10,41,-2.11,73],[-122,-674,30,77,2.44,110],[-876,583,33,34,3.05,18],[-786,662,21,42,2.24,283,"One Raffles Place Tower 1"],
  [201,-441,46,46,2.61,90],[-1003,629,36,75,-1.86,16,"OCBC Bank"],[-936,651,25,61,-0.29,16,"OCBC Bank"],[-974,605,26,45,-1.86,16,"OCBC Bank"],[-1032,657,15,55,-1.86,16,"OCBC Bank"],[906,761,84,89,1.66,30,"Cloud Forest"],[-582,627,32,48,1.29,95,"HSBC"],
  [-1160,547,32,81,-0.53,18],[-575,1054,22,68,1.00,245,"Marina Bay Tower"],[52,-529,26,52,0.32,181],[51,-529,37,42,1.07,150],[-848,-505,56,69,0.97,30,"Lee Kong Chian School of Bus"],[-799,-524,30,30,-0.60,30,"Lee Kong Chian School of Bus"],[-895,-138,42,113,1.08,18,"Peninsula Shopping Centre"],
  [-572,868,42,56,2.72,100,"OUE Bayfront"],[-1091,-14,50,69,2.65,30,"Old Hill Street Police Stati"],[-1158,21,15,66,-2.06,30,"Old Hill Street Police Stati"],[-1118,22,20,35,-2.06,30,"Old Hill Street Police Stati"],[-730,-405,10,143,-2.12,24,"SMRT Headquarters"],[-681,-390,15,64,-2.12,24,"SMRT Headquarters"],[-746,-454,15,44,-2.12,24,"SMRT Headquarters"],
  [-759,-414,5,74,-2.12,24,"SMRT Headquarters"],[-772,-449,15,21,-0.55,24,"SMRT Headquarters"],[181,-508,45,46,-2.09,18],[169,-174,16,113,3.10,17],[181,-141,11,49,3.10,17],[113,-552,26,53,0.36,181],[113,-552,38,42,1.07,150],
  [-976,607,22,63,-2.04,198],[-650,721,56,105,1.37,16,"CIMB Plaza"],[-711,1095,49,51,-0.56,18,"One Raffles Quay South Tower"],[-235,-386,24,118,-0.51,18,"South Beach Residences"],[-882,743,19,139,3.09,18],[-906,750,29,35,3.09,18],[-872,657,19,35,3.09,18],
  [-616,533,20,34,0.45,18],[-805,-185,58,76,2.62,18],[98,-307,17,73,-2.10,107],[-805,671,16,34,3.04,209,"One Raffles Place Tower 2"],[-822,679,15,16,1.47,209,"One Raffles Place Tower 2"],[-876,583,28,29,3.05,260],[-855,181,16,119,2.53,15,"Front Hall"],
  [-836,171,5,79,2.53,15,"Front Hall"],[-877,193,5,74,2.53,15,"Front Hall"],[-866,164,11,25,2.53,15,"Front Hall"],[-56,-974,20,182,0.84,10,"Duo Galleria"],[5,-1105,25,96,0.84,10,"Duo Galleria"],[46,-974,10,115,2.41,10,"Duo Galleria"],[-814,594,48,76,-1.65,33,"UOB Plaza"],
  [-114,-909,65,178,0.75,8,"Guoco Midtown II"],[-214,-424,24,31,2.63,151],[-805,-192,35,35,2.61,111],[-876,583,27,27,-1.80,280],[-872,-809,62,75,0.86,56,"Lazada One"],[-475,-154,24,79,1.11,11,"Singapore Recreation Club"],[-471,-168,5,34,1.11,11,"Singapore Recreation Club"],
  [-796,860,30,31,2.34,18],[-498,838,45,64,-1.62,36],[-516,797,15,35,3.09,36],[-942,-20,40,115,-2.13,13],[-643,628,25,37,1.54,148],[-20,-943,29,34,-0.94,185],[-40,-962,15,24,-2.51,185],
  [3,-953,15,19,-2.51,185],[519,-1147,46,49,-0.22,18],[519,-1147,46,48,-0.22,18],[-419,-477,25,111,-2.17,20],[-390,-475,5,71,-2.17,20],[-405,-449,5,66,-2.17,20],[519,-1147,44,47,-0.22,18],
  [51,-529,40,45,1.07,90],[-648,551,24,27,2.00,168],[-825,659,16,34,2.22,179,"One Raffles Place Tower 2"],[-222,-774,82,94,0.91,11,"Milieu @ Middle Road"],[99,-856,28,35,-2.36,150],[76,-869,14,15,-2.36,150],[125,-844,9,20,-2.36,150],
  [-1154,550,19,80,2.61,153],[-876,583,26,26,0.69,270],[514,-1148,31,45,-0.22,18],[154,-911,28,35,0.79,150],[142,-933,14,15,0.79,150],[167,-885,9,20,0.79,150],[113,-552,41,45,-2.07,90],
  [-877,-804,50,81,0.90,56],[-805,-185,58,76,2.62,10,"Peninsula Plaza"],[-767,589,33,33,0.68,18],[-1371,271,30,66,2.31,18,"Paradox Singapore Merchant C"],[-1381,219,10,40,0.74,18,"Paradox Singapore Merchant C"],[-1414,266,10,35,0.74,18,"Paradox Singapore Merchant C"],[-663,198,19,29,-2.11,15,"Singapore Cricket Club"],
  [-682,172,15,29,-2.11,15,"Singapore Cricket Club"],[-635,207,15,19,-2.11,15,"Singapore Cricket Club"],[-642,625,29,38,1.54,96],[-1013,937,39,50,1.03,136],[-229,-395,23,24,1.06,154],[-124,-75,20,45,-0.55,76],[-701,583,47,82,1.99,12,"Six Battery Road"],
  [-1,-939,39,39,-2.45,18],[-37,-957,15,34,-2.45,18],[15,-920,10,29,-0.88,18],[-24,-929,10,25,-2.45,18],[-124,-677,30,76,-0.70,63],[-776,225,19,60,2.49,15,"The Arts House"],[-765,234,10,30,2.49,15,"The Arts House"],
  [305,-1017,19,52,-1.47,110,"PARKROYAL Serviced Suites Si"],[319,-1035,15,21,-1.47,110,"PARKROYAL Serviced Suites Si"],[325,-1002,15,16,-1.47,110,"PARKROYAL Serviced Suites Si"],[-1019,-488,54,56,-0.58,30,"School of Law & Kwa Geok Cho"],[-975,-475,30,34,-2.15,30,"School of Law & Kwa Geok Cho"],[-1049,-505,15,30,-0.58,30,"School of Law & Kwa Geok Cho"],[-805,190,26,76,-0.62,15,"Parliament Secretariat's Off"],
  [-668,792,21,93,1.30,18,"The Arcade"],[514,-1147,38,45,-0.23,18],[33,-8,26,49,1.86,21],[38,7,5,39,1.86,21],[26,-23,5,34,1.86,21],[-669,673,61,63,-1.67,14,"Singapore Land Tower"],[-848,853,40,48,3.10,95,"GSH Plaza"],
  [-1104,617,27,45,-2.02,177,"Pickering Operation Complex"],[-640,630,25,36,1.54,69],[-627,612,10,21,1.54,69],[-952,-99,35,60,2.62,52,"lyf Funan Singapore"],[-882,743,19,139,3.09,13,"CapitaSpring"],[-906,750,29,35,3.09,13,"CapitaSpring"],[-872,657,19,35,3.09,13,"CapitaSpring"],
  [-149,143,26,49,-0.10,10,"Esplanade Annexe"],[-177,140,10,58,-0.10,10,"Esplanade Annexe"],[-1160,656,38,142,1.04,18],[74,-1027,14,74,-2.83,18],[70,-1002,10,20,-2.83,18],[79,-1052,10,20,-2.83,18],[-640,630,24,37,1.54,92],
  [-2,-429,59,60,2.62,13,"Suntec Tower 5"],[82,-1003,26,29,-0.99,193],[76,-1024,15,16,-2.56,193],[-1148,554,58,81,-0.53,18],[-913,885,31,44,-0.50,145],[-1081,-646,39,75,0.85,13,"National Museum of Singapore"],[-1124,-677,20,30,0.85,13,"National Museum of Singapore"],
  [-1041,-669,10,55,0.85,13,"National Museum of Singapore"],[-1099,-694,10,55,0.85,13,"National Museum of Singapore"],[-711,-325,5,59,0.52,34,"Capitol Building"],[-730,-342,10,29,0.52,34,"Capitol Building"],[-752,-358,10,29,0.52,34,"Capitol Building"],[-713,-287,15,16,2.10,34,"Capitol Building"],[-796,860,25,26,2.34,18],
  [-837,989,31,37,2.87,180],[-792,1054,32,42,2.59,158],[-643,1163,23,44,0.20,227],[-90,175,30,70,1.50,9,"Singtel Waterfront Theatre"],[-621,535,12,38,0.45,175],[-433,494,28,58,2.79,12],[141,518,49,51,0.88,13],
  [154,491,10,36,0.88,13],[-879,-205,45,80,-2.06,13],[-594,677,34,42,2.95,55,"Tung Centre"],[-797,1043,59,70,-0.55,18],[-952,-99,35,60,-0.52,40],[-645,-189,29,36,1.77,11],[-656,-164,15,15,1.77,11],
  [35,-3,26,39,1.86,18],[98,-254,11,129,1.45,17,"Nihon Food Street"],[73,-249,6,40,1.45,17,"Nihon Food Street"],[114,-261,6,30,1.45,17,"Nihon Food Street"],[-637,630,24,41,1.47,22],[-630,662,10,39,-0.10,22],[-617,610,15,20,-0.10,22],
  [-663,630,10,20,-0.10,22],[-56,-450,33,35,-0.96,33],[-74,-425,14,15,-0.96,33],[-711,1095,35,38,2.60,146],[-846,239,33,61,0.95,15,"Chamber"],[-570,1112,22,41,-0.56,215,"Central Park Tower"],[235,16,18,105,1.04,10],
  [-349,-856,64,77,-2.22,18,"InterContinental Singapore"],[-803,-377,38,59,-2.13,34,"The Capitol Kempinski Hotel"],[367,-1042,50,65,-2.51,13,"The Furniture Mall"],[347,-1015,15,45,-2.51,13,"The Furniture Mall"],[-1002,70,26,31,-2.11,116],[35,-2,24,39,1.86,18],[-844,736,16,62,-0.07,76,"Bank of Singapore Centre"],
  [-824,716,21,21,1.50,76,"Bank of Singapore Centre"],[-604,-589,55,55,2.48,8],[-596,-640,25,35,2.48,8],[-627,-613,10,45,2.48,8],[-644,-189,26,30,0.17,9,"Saint Andrew's Cathedral"],[-656,-164,15,15,1.74,9,"Saint Andrew's Cathedral"],[-884,-628,54,64,-2.23,30,"Li Ka Shing Library"],
  [-617,-472,15,76,-0.61,24,"Former Dormitories"],[-633,-520,15,46,-2.18,24,"Former Dormitories"],[-125,-668,30,94,2.49,10,"Shaw Towers"],[-112,-606,10,66,0.92,10,"Shaw Towers"],[-102,-669,5,64,2.49,10,"Shaw Towers"],[-586,625,27,40,-1.86,55,"HSBC"],[35,-1,22,39,1.86,18],
  [-718,393,20,67,-0.62,15],[-698,395,15,26,-0.62,15],[-831,987,25,46,2.64,97,"18 Robinson"],[-843,972,10,20,2.64,97,"18 Robinson"],[-498,839,44,63,-1.62,25],[-1002,635,38,96,-2.04,21],[354,607,24,119,-0.12,22],
  [-637,629,27,32,1.54,18],[-624,611,11,16,1.54,18],[-1160,656,38,142,1.04,13,"Great Eastern Centre"],[-1410,42,35,44,0.25,15],[-1304,572,34,125,-2.07,26],[-250,-360,24,59,-0.51,18],[-1231,169,47,53,2.77,40,"Soho @ Central"],
  [-603,-752,29,62,2.44,68,"Hotel Grand Pacific"],[-741,994,31,42,2.58,112,"6 Raffles Quay"],[-1295,200,26,61,2.81,85,"Central Office 1"],[-937,647,27,65,2.85,56],[-1148,554,58,81,-0.53,13,"One George Street"],[-613,-597,18,63,2.50,86],[-952,-329,34,74,-2.07,30],
  [-926,-573,29,63,-2.27,30,"School of Accountancy"],[-924,-537,24,24,-0.70,30,"School of Accountancy"],[36,0,20,40,1.86,18],[-1364,-2,39,85,-0.37,15,"The Cannery"],[-1364,51,15,49,1.20,15,"The Cannery"],[-1350,35,15,25,-0.37,15,"The Cannery"],[74,-206,18,18,-1.39,141],
  [-1415,-26,51,105,-0.62,15,"The Foundry"],[-858,-277,34,48,1.10,42,"Singapore Chinese Chamber of"],[-1054,217,28,31,-0.70,100],[-781,725,37,80,3.06,18,"One Raffles Place"],[-839,808,34,35,-0.06,96],[74,-1030,15,70,0.40,18],[78,-1053,10,20,0.40,18],
  [-858,-117,21,39,2.64,84,"Peninsula Hotel"],[-173,-556,23,29,1.04,124],[-11,-206,11,26,2.62,14],[5,-218,10,16,-2.10,14],[20,-218,11,15,2.62,14],[-613,1101,44,46,-1.36,25],[-596,1129,20,26,-1.36,25],
  [1003,-487,24,88,-1.47,12,"PAssion WaVe @ Marina Bay"],[994,-470,10,39,-1.47,12,"PAssion WaVe @ Marina Bay"],[1053,-499,15,19,0.10,12,"PAssion WaVe @ Marina Bay"],[-189,-531,24,29,1.04,110],[-1320,564,34,160,-2.07,13,"PARKROYAL COLLECTION Pickeri"],[-79,-640,51,51,2.53,18],[-1159,651,22,78,1.06,75],
  [-776,974,26,42,-0.56,120],[35,-1,18,48,1.86,37],[-796,860,21,21,-2.36,280],[-921,-59,27,52,1.05,40],[-777,688,15,29,-0.90,215,"One Raffles Place Tower 1"],[-1062,-441,39,54,-0.51,24,"School of Social Sciences & "],[-1072,-402,19,24,-0.51,24,"School of Social Sciences & "],
  [-1078,-461,10,34,-0.51,24,"School of Social Sciences & "],[-884,-196,23,58,1.09,47],[-688,853,26,36,-1.09,195],[-670,1148,44,54,0.98,22],[-638,1181,24,35,0.98,22],[-278,-575,28,57,-0.63,36,"Wework Beach Centre"],[-77,-863,20,21,-0.62,104],
  [-103,-875,10,26,-2.19,104],[-613,738,21,21,-1.87,179],[-885,-426,35,36,-2.04,30,"Stamford Place"],[-892,-374,10,64,2.67,30,"Stamford Place"],[-501,756,26,71,1.39,10],[-461,761,10,21,2.96,10],[-541,752,10,21,2.96,10],
  [449,832,56,75,-0.26,13,"IMBA Theatre"],[-767,588,21,22,0.69,162],[-765,-314,24,56,1.05,34,"Capitol Theatre"],[-637,630,24,41,1.47,9,"MYP Centre"],[-630,662,10,39,-0.10,9,"MYP Centre"],[-617,610,15,20,-0.10,9,"MYP Centre"],[-663,630,10,20,-0.10,9,"MYP Centre"],
  [0,-747,58,63,2.37,13,"Guoco Midtown Office Tower"],[-79,-640,51,51,2.53,18,"Midtown Bay"],[-898,-98,24,52,1.06,40],[-593,-462,10,87,-0.62,24],[-624,-533,5,123,-2.19,24],[36,0,17,43,1.86,40],[439,-1137,44,110,-1.13,10,"The Concourse"],
  [-979,-557,25,54,-2.72,30,"SMU Connexion"],[-997,-554,10,34,-2.72,30,"SMU Connexion"],[-956,-524,10,25,-2.72,30,"SMU Connexion"],[-72,-652,22,35,1.22,114],[-781,-742,29,51,0.85,25,"Old St Joseph's Institution"],[-765,-764,15,24,2.42,25,"Old St Joseph's Institution"],[-826,-743,15,20,2.42,25,"Old St Joseph's Institution"],
  [-777,-697,15,15,0.85,25,"Old St Joseph's Institution"],[-100,135,30,35,-0.07,8],[294,-1050,14,84,-0.93,21,"PARKROYAL on Beach Road"],[334,-1091,14,30,-0.93,21,"PARKROYAL on Beach Road"],[280,-1057,14,30,-0.93,21,"PARKROYAL on Beach Road"],[247,-1026,14,20,-0.93,21,"PARKROYAL on Beach Road"],[-797,1043,59,70,-0.55,13,"Hong Leong Building"],
  [-815,15,32,32,1.28,28],[-767,588,20,21,-2.46,162],[-784,87,12,78,-0.52,20],[-42,-957,20,94,0.75,13,"Duo Tower"],[5,-940,25,45,0.75,13,"Duo Tower"],[20,-958,20,20,2.32,13,"Duo Tower"],[-1008,928,51,60,-0.54,18],
  [246,-982,34,102,0.63,14,"The Plaza"],[-683,-642,25,49,-0.68,67,"SMU Administration Building"],[155,-312,31,53,-3.00,17],[-649,-769,34,40,-0.68,68,"Hotel Royal Queens"],[36,1,15,42,1.86,46],[-1373,271,49,66,2.45,21],[514,-1144,25,33,-1.05,148],
  [-1300,1,35,61,-2.14,15,"Traders Market"],[-1319,22,20,31,-2.14,15,"Traders Market"],[-1267,16,10,25,-0.57,15,"Traders Market"],[-676,-915,36,56,2.44,14],[-659,-877,20,41,0.87,14],[-641,-906,26,31,0.87,14],[-652,-688,36,62,-0.69,27],
  [-813,1033,20,58,2.59,38],[-779,1026,19,30,-2.12,38],[-814,1069,5,44,-2.12,38],[183,-269,28,29,3.09,46],[169,-569,40,50,1.05,20,"Suntec City"],[-152,-938,20,36,0.89,104],[-920,-151,18,40,-0.52,84,"Excelsior Hotel"],
  [529,-1157,46,50,-2.59,13,"The Concourse Office Tower"],[523,-1197,25,26,-1.02,13,"The Concourse Office Tower"],[505,-1137,15,30,-2.59,13,"The Concourse Office Tower"],[-649,796,19,52,-1.83,65],[-756,133,22,32,2.63,20],
// @end
];
const HEIGHTS = { 'Mandarin Oriental': 70, 'Parkroyal Collection': 72, 'Pan Pacific': 115, 'Ritz': 110, 'Conrad': 110, 'Suntec Tower 5': 75, 'Suntec Tower': 181, 'South Beach Tower': 218, 'South Beach Residences': 180,
  'UOB Plaza Tower 1': 280, 'UOB Plaza Tower 2': 162, "Saint Andrew's Cathedral": 21, 'Marina Square': 22, 'Millenia Walk': 22, 'Grand Park City Hall': 40, 'Raffles City Shopping': 30 };
const STONE = ['Old City Hall', 'Old Supreme Court', 'Fullerton', 'Victoria Theatre', 'Cricket Club', 'Asian Civilisations', 'Parliament', 'Cathedral', 'Recreation Club', 'Supreme Court', 'Raffles Hotel', 'Capitol', 'Arts House'];

// Marina Bay and the Marina Channel (outline of the Marina Reservoir), the mouth of the Singapore River
const BAY = [[810, 632], [170, 434], [94, 471], [80, 514], [106, 593], [93, 657], [36, 706], [10, 789], [-37, 859], [-133, 937], [-124, 963], [-201, 1110], [-238, 1165], [-379, 1088], [-348, 1040], [-385, 951], [-462, 966], [-549, 949], [-468, 867], [-465, 812], [-455, 732], [-455, 641], [-378, 456], [-390, 416], [-436, 426], [-399, 198], [-255, 203], [-221, 228], [-189, 207], [-76, 213], [-2, 316], [36, 340], [89, 343], [247, 335], [254, 227], [661, 247], [705, 246], [760, 209], [787, 158], [792, 91], [700, -548], [688, -771], [724, -878], [780, -966], [990, -1146], [1092, -1236], [1300, -1300], [1634, -868], [1313, -830], [1074, -827], [982, -881], [922, -819], [900, -623], [986, -240], [1162, 175], [1402, 551], [1747, 925], [1773, 949], [1519, 1135], [1422, 1005], [1399, 1023], [1140, 816]];
const RIVER = stripPoly([[-1042, 143], [-961, 191], [-850, 424], [-804, 479], [-758, 503], [-698, 499], [-650, 475], [-560, 372], [-492, 300], [-400, 300]], 64);
// East Coast Parkway: Benjamin Sheares Bridge over the channel, then the viaduct past the Flyer and across the bay
const ECP = [[1740, -530], [1390, -504], [896, -403], [700, -351], [614, -327], [553, -309], [514, -279], [484, -236], [455, -195], [436, -140], [426, -90], [420, 7], [415, 111], [410, 246], [409, 363], [415, 500], [430, 650], [420, 800], [380, 950]];
const HELIX = [[274, 227], [284, 258], [291, 293], [295, 330], [295, 380], [289, 411], [270, 470], [240, 520], [205, 560]];

export default {
  id: 'marina-bay',
  sources: [
    { what: 'Building footprints and heights, shoreline of the bay, bridges and the expressway (map data, ODbL)', url: 'https://www.openstreetmap.org/#map=16/1.2900/103.8580' },
    { what: 'Circuit history, layout and the landmarks it passes', url: 'https://en.wikipedia.org/wiki/Marina_Bay_Street_Circuit' },
    { what: 'Circuit guide with photographs', url: 'https://www.racingcircuits.info/asia/singapore/marina-bay-singapore.html' },
    { what: '2026 circuit map with grandstands and zones', url: 'https://www.travelandsports.com.au/wp-content/uploads/2025/11/2026-marina-bay-street-circuit-map.pdf' },
    { what: 'Circuit park map', url: 'https://singaporegp.sg/media/2023/circuit-park-map/2023-08-16-circuit-park-map.pdf' },
    { what: 'Corner guide (Sheares, Memorial, Anderson Bridge, Esplanade)', url: 'https://www.amberlounge.com/journal/marina-bay-street-circuit-guide' },
    { what: 'Marina Bay Sands: three 55 storey towers joined by the 340 m SkyPark', url: 'https://en.wikipedia.org/wiki/Marina_Bay_Sands' },
    { what: 'Singapore Flyer: 150 m wheel, 165 m high', url: 'https://en.wikipedia.org/wiki/Singapore_Flyer' },
  ],
  config: {
    city: 0, skyline: 0.45, mountains: 0, trees: 0.55, kinds: ['broadleaf', 'broadleaf', 'palm'], margin: 700,
    water: { mode: 'poly', points: [BAY, RIVER], margin: 14, edge: 10, quay: true }, yachts: false,
    fans: ['#e10600', '#ffffff', '#1f2a44', '#f4c20d'],
  },
  build(ctx) {
    exactClear(ctx);
    const { kit, isNight, path } = ctx, low = ctx.quality === 'low';
    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');
    const isStone = n => n && STONE.some(q => n.includes(q));
    const reserveRect = (x, z, w, d, rot, pad = 22) => {
      const c = Math.cos(rot), s = Math.sin(rot);
      const cell = Math.max(10, Math.min(18, Math.min(w, d)));
      const nx = Math.max(1, Math.ceil(w / cell)), nz = Math.max(1, Math.ceil(d / cell));
      const r = 0.5 * Math.hypot(w / nx, d / nz) + pad;
      for (let i = 0; i < nx; i++) {
        const lx = ((i + 0.5) / nx - 0.5) * w;
        for (let j = 0; j < nz; j++) {
          const lz = ((j + 0.5) / nz - 0.5) * d;
          kit.reserve({ x: x + lx * c + lz * s, z: z - lx * s + lz * c, r });
        }
      }
    };
    const reservePolyLine = (pts, halfW, pad = 22) => {
      const step = Math.max(8, halfW);
      const r = Math.hypot(halfW, step * 0.5) + pad;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
        const len = Math.hypot(x1 - x0, z1 - z0);
        const n = Math.max(1, Math.ceil(len / step));
        for (let k = 0; k <= n; k++) {
          const t = k / n;
          kit.reserve({ x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, r });
        }
      }
    };

    // ---- the city (textured stone / glass / hotel everywhere — zero raw untextured 'box' blocks!)
    // Exclude OSM roof footprints that overlap our bespoke hero landmarks (MBS SkyPark, Gardens domes)
    const SKIP_FABRIC = new Set(['SkyPark', 'Flower Dome', 'Cloud Forest']);
    const built = fabric(ctx, heights(FABRIC.filter(r => !SKIP_FABRIC.has(r[6])), HEIGHTS), {
      keep: [0.3, 0.6, 1],
      style: r => isStone(r[6]) ? 'stone' : r[5] > 60 ? 'glass' : 'hotel',
      color: (r, st, rnd) => st === 'stone' ? '#e4e0d4' : st === 'glass' ? ['#6f8fa8', '#8fa8ba', '#5f7f98', '#9fb0b8', '#4f6f88'][Math.floor(rnd * 5)] : ['#e4dfd2', '#d7d1c3', '#eceae2', '#cfd4d8'][Math.floor(rnd * 4)],
      roof: (r, st) => st === 'stone' && r[5] < 30 && r[2] * r[3] < 4000 ? 'hip' : 'flat', roofColor: () => '#8a5a44',
      lit: r => r[5] > 60 ? 0.72 : r[5] > 24 ? 0.6 : 0.36,
    });
    for (const b of built) reserveRect(b.x, b.z, b.w, b.d, b.rot);
    nameOn(ctx, built, 'Swiss', 'SWISSOTEL', { h: 11, color: '#ffffff', crown: '#ffe6b0' });
    nameOn(ctx, built, 'Fullerton Hotel', 'THE FULLERTON HOTEL', { h: 4, color: '#ffe9b8', crown: '#ffd890' });
    for (const [m, c] of [['UOB Plaza Tower 1', '#ffffff'], ['One Raffles Place Tower 1', '#ffffff'], ['Ocean Financial', '#9fd0ff'], ['Millenia Tower', '#ffe6b0'], ['Marina Bay Financial Centre Tower', '#bfe0ff'], ['South Beach Tower', '#ffffff'], ['Raffles City Tower', '#ffe6b0']]) nameOn(ctx, built, m, '', { crown: c });

    // Stepped architectural crowns & spires on Singapore's major Raffles Place & Marina skyline towers
    if (!low) {
      const crowned = new Set();
      for (const b of built) {
        if (b.h >= 140 && Math.min(b.w, b.d) >= 18) {
          const key = `${Math.round(b.x / 55)},${Math.round(b.z / 55)}`;
          if (!crowned.has(key)) {
            crowned.add(key);
            towerCrown(kit, {
              x: b.x, y: b.top, z: b.z, w: b.w, d: b.d, rot: b.rot,
              crownH: Math.min(11, b.h * 0.055),
              color: '#d4dce4', glassColor: '#3a5874',
              accentColor: isNight ? '#bfe0ff' : '#d8e4ee',
              spireH: b.h >= 210 ? 18 : 0,
              lit: 0.75,
            });
          }
        }
      }
    }

    // ---- Singapore Flyer: 150 m real 3D truss observation wheel, 165 m to the top, beside the pit straight
    observationWheel(kit, {
      x: 578, z: 143, r: 75, clear: 15, rot: Math.PI - 2.48, cabins: 28,
      rimColor: isNight ? '#8fd0ff' : '#e8eaee',
      nightAccent: '#78ccff',
      spokeColor: isNight ? '#bce2ff' : '#cfd6de',
      legColor: '#e8eaee',
      cabinColor: '#f2f4f8',
      glassColor: '#487696',
      speed: 0.024,
      overTrack: true,
      station: false,
    });
    kit.reserve({ x: 578, z: 143, r: 28 });
    // Sculpted 3-level glazed Singapore Flyer boarding terminal rotunda (clear of the pit-entry corridor)
    {
      const x = 588, z = 148, g = ctx.groundY(x, z);
      if (ctx.clearOfTrack(x, z, 40, 3)) {
        const sds = kit.q(16, 24, 30);
        kit.cylinder({ x, z, y: g, r: 36.5, rTop: 36.0, h: 3.2, sides: sds, color: '#cbc8c0', lit: 0.5, reserve: false });
        kit.cylinder({ x, z, y: g + 3.2, r: 34.4, rTop: 34.4, h: 9.2, sides: sds, color: '#385872', mat: mGlass, lit: 0.72, reserve: false });
        kit.cylinder({ x, z, y: g + 12.4, r: 38.2, rTop: 37.2, h: 1.8, sides: sds, color: '#e4e7ec', capColor: '#566858', mat: mMetal, lit: 0.65, reserve: false });
        if (!low) {
          kit.cylinder({ x, z, y: g + 7.4, r: 35.4, rTop: 35.4, h: 0.9, sides: sds, color: '#d8dce2', mat: mMetal, lit: 0.65, cap: false, reserve: false });
          if (isNight) kit.cylinder({ x, z, y: g + 12.2, r: 37.8, rTop: 37.8, h: 0.45, sides: sds, color: '#8fd0ff', mat: 'emis', cap: false, reserve: false });
        }
        kit.reserve({ x, z, r: 52 });
      }
    }

    // ---- Marina Bay Sands: three 193 m splayed twin-leg towers & cantilevered boat-shaped SkyPark
    {
      const T = [[247, 897], [304, 794], [336, 695]], dx = 0.403, dz = -0.915, rot = Math.atan2(dx, dz);
      // Local tower frame: along-bay axis is (dx, dz) -> +local Z; bay-to-garden axis is (-dz, dx) -> +local X
      let top = 0;
      for (const [x, z] of T) {
        const g = ctx.groundY(x, z);
        const { pt } = localFrame(x, g, z, rot);
        // Main vertical west/bayward tower leg (sits at local x = 0, full 193 m height)
        const mainT = kit.building({ x, z, w: 22, d: 52, h: 193, rot, style: 'glass', color: '#7a9bb2', lit: 0.85 });
        const [cxT, , czT] = pt(-12.5, 0, 0);
        reserveRect(cxT, czT, 48, 56, rot);
        top = Math.max(top, mainT.top);
        // Splayed east/garden curved leg (3 stepped converging segments leaning into the main tower as it rises!)
        const segs = [
          { y0: 0, h: 66, xOff: -25, w: 17, d: 50 },
          { y0: 66, h: 62, xOff: -19.5, w: 16, d: 50 },
          { y0: 128, h: 65, xOff: -14.0, w: 15, d: 51 },
        ];
        for (const sg of segs) {
          const [sx, , sz] = pt(sg.xOff, 0, 0);
          kit.building({ x: sx, z: sz, y: g + sg.y0, w: sg.w, d: sg.d, h: sg.h, rot, style: 'glass', color: '#8ca9be', lit: 0.80, reserve: false });
        }
        // Recessed glowing central vertical glass atrium linking the two splayed legs (ground to y=132)
        const [ax, , az] = pt(-12.0, 0, 0);
        kit.box({ x: ax, z: az, y: g, w: 9.0, d: 40, h: 132, rot, color: isNight ? '#ffdca2' : '#4a6b82', mat: isNight ? 'emis' : mGlass, lit: 0.78, reserve: false });
        // Horizontal architectural floor-plate banding & vertical silver spine ribs on each tower face
        if (!low) {
          for (const fy of [65, 127, 178]) {
            const [bx, , bz] = pt(-8.5, 0, 0);
            kit.box({ x: bx, z: bz, y: g + fy, w: 40 - (fy / 193) * 10, d: 54.2, h: 2.2, rot, color: '#dde2e8', mat: mMetal, lit: 0.85, reserve: false });
          }
          for (const lz of [-26.4, 26.4]) {
            const [rx, , rz] = pt(-7.5, 0, lz);
            kit.box({ x: rx, z: rz, y: g, w: 28, d: 1.4, h: 193, rot, color: '#ced5dc', mat: mMetal, lit: 0.72, reserve: false });
          }
        }
      }

      // Sculpted Boat-Shaped Sands SkyPark Deck (340 m long, cantilevered prow jutting north over Tower 1!)
      const cx = 304 + dx * 24, cz = 794 + dz * 24;
      const skyF = localFrame(cx, top, cz, rot);
      const [skX, , skZ] = skyF.pt(-7, 0, 26);
      reserveRect(skX, skZ, 44, 396, rot);
      // Tapered underside keel hull sections (widest across the center, sweeping gracefully into a pointed cantilevered prow!)
      const hullTiers = [
        { y: 0.0, h: 2.2, w: 28, d: 282, zOff: -8, col: '#b8c0c8' },
        { y: 2.2, h: 2.4, w: 35, d: 318, zOff: 4, col: '#cfd6dc' },
        { y: 4.6, h: 3.0, w: 40, d: 344, zOff: 12, col: '#e2e6ea' },
      ];
      for (const ht of hullTiers) {
        const [hx, , hz] = skyF.pt(-7, 0, ht.zOff);
        kit.box({ x: hx, z: hz, y: top + ht.y, w: ht.w, d: ht.d, h: ht.h, rot, color: ht.col, mat: mMetal, lit: 0.82, reserve: false });
      }
      // Cantilevered pointed observation prow deck extending out beyond the northern tower (+Z along bay)
      const [prowX, , prowZ] = skyF.pt(-7, 0, 198);
      kit.box({ x: prowX, z: prowZ, y: top + 5.2, w: 24, d: 34, h: 2.2, rot, color: '#e6eaee', mat: mMetal, lit: 0.88, reserve: false });
      const [tipX, , tipZ] = skyF.pt(-7, 0, 219);
      kit.box({ x: tipX, z: tipZ, y: top + 5.8, w: 12, d: 14, h: 1.5, rot, color: '#eef2f5', mat: mMetal, lit: 0.9, reserve: false });
      // Rooftop Infinity Pool (turquoise-cyan strip along bayward +X edge) + lush SkyPark garden deck strip
      const [poolX, , poolZ] = skyF.pt(5, 0, 12);
      kit.box({ x: poolX, z: poolZ, y: top + 7.6, w: 12, d: 165, h: 0.8, rot, color: isNight ? '#44d4ff' : '#2ea6c8', mat: isNight ? 'emis' : mGlass, lit: 0.9, reserve: false });
      const [gdnX, , gdnZ] = skyF.pt(-12, 0, 10);
      kit.box({ x: gdnX, z: gdnZ, y: top + 7.6, w: 16, d: 270, h: 1.4, rot, color: '#4d784a', lit: 0.55, reserve: false });
      if (!low) {
        // Stylized rooftop SkyPark palm canopies along the garden promenade + glazed observation parapet
        for (let zOff = -120; zOff <= 165; zOff += 38) {
          const [px, , pz] = skyF.pt(-11, 0, zOff);
          kit.dome({ x: px, z: pz, y: top + 9.8, r: 5.5, h: 4.5, sides: 8, rings: 4, color: '#4c7e44', lit: 0.5 });
        }
        const [railX, , railZ] = skyF.pt(-7, 0, 12);
        kit.box({ x: railX, z: railZ, y: top + 7.6, w: 40.4, d: 344, h: 1.2, rot, color: '#7098b4', mat: mGlass, lit: 0.7, reserve: false });
      }
      if (isNight) {
        for (const sd of [-1, 1]) {
          kit.lightStrip({
            from: skyF.pt(-7 + sd * 20.2, 5.8, -158),
            to: skyF.pt(-7 + sd * 20.2, 5.8, 184),
            thick: 1.4, color: '#ffe9c0',
          });
        }
      }
      kit.label({ text: 'MARINA BAY SANDS', x: 304 - 0.915 * 12.2, z: 794 - 0.403 * 12.2, y: top - 22, rot: rot - Math.PI / 2, w: 46, h: 5.5, color: '#ffffff', bg: null, glow: isNight });

      // ---- ArtScience Museum: 10 sculpted curved white lotus petals rising from a dark circular lily pond
      {
        const a = ctx.geoToWorld(1.2863, 103.8593), g = ctx.groundY(a.x, a.z);
        const pondS = kit.q(16, 24, 30);
        // Dark reflective lotus pond plinth + circular museum drum base
        kit.cylinder({ x: a.x, z: a.z, y: g, r: 34, rTop: 34, h: 1.8, sides: pondS, color: '#1b3446', capColor: '#122838', lit: 0.45, reserve: false });
        kit.cylinder({ x: a.x, z: a.z, y: g + 1.8, r: 16.5, rTop: 15.0, h: 5.8, sides: pondS, color: '#e6e8ea', lit: 0.82, reserve: false });
        // 10 curved two-stage lotus petals radiating & sweeping steeply upward with varied heights and skylight tips
        for (let i = 0; i < 10; i++) {
          const an = (i / 10) * Math.PI * 2;
          const ca = Math.cos(an), sa = Math.sin(an);
          const vary = ((i * 7) % 5) / 4;
          const rMid = 17.5 + 3.5 * vary;
          const hMid = 12.5 + 4.5 * vary;
          const rTip = 24.0 + 9.5 * vary;
          const hTip = 25.5 + 13.5 * vary;
          // Lower sweeping cradle segment
          kit.beam({
            from: [a.x + ca * 7.5, g + 3.5, a.z + sa * 7.5],
            to: [a.x + ca * rMid, g + hMid, a.z + sa * rMid],
            thick: 7.2, width: 10.5, color: '#edf0f2', lit: 0.88,
          });
          // Upper skyward-flaring sculpted petal blade
          kit.beam({
            from: [a.x + ca * (rMid - 1.0), g + hMid - 1.0, a.z + sa * (rMid - 1.0)],
            to: [a.x + ca * rTip, g + hTip, a.z + sa * rTip],
            thick: 5.8, width: 8.6, color: '#f4f6f8', lit: 0.92,
          });
          if (!low) {
            // Skylight glass tip cap & subtle exterior structural rib
            kit.beam({
              from: [a.x + ca * (rTip - 0.8), g + hTip - 0.6, a.z + sa * (rTip - 0.8)],
              to: [a.x + ca * (rTip + 0.6), g + hTip + 1.2, a.z + sa * (rTip + 0.6)],
              thick: 3.4, width: 6.8, color: isNight ? '#ffe6b8' : '#527894', mat: isNight ? 'emis' : mGlass, lit: 0.9,
            });
          }
        }
        kit.reserve({ x: a.x, z: a.z, r: 50 });
      }

      // ---- Gardens by the Bay: geodesic glass conservatories (Flower Dome & Cloud Forest) + sculpted Supertree Grove
      geodesicDome(kit, {
        x: 751, z: 689, r: 62, h: 34, drumH: 5.5,
        shellColor: '#88b2c4', shellMat: 'glass', ribColor: '#eef2f5', ribMat: 'metal',
        drumColor: '#dad8d0', diagrid: true, ribs: 18, rings: 4, oculus: false, colonnade: true, lit: 0.7,
      });
      kit.reserve({ x: 751, z: 689, r: 84 });
      geodesicDome(kit, {
        x: 905, z: 764, r: 48, h: 52, drumH: 6.0,
        shellColor: '#82aec2', shellMat: 'glass', ribColor: '#eef2f5', ribMat: 'metal',
        drumColor: '#dad8d0', diagrid: true, ribs: 16, rings: 5, oculus: false, colonnade: true, lit: 0.72,
      });
      kit.reserve({ x: 905, z: 764, r: 70 });
      // Hyperbolic flared Supertrees + elevated OCBC Skyway linking trees in the grove
      {
        const n = kit.q(5, 9, 12);
        const trees = [];
        for (let i = 0; i < n; i++) {
          const sx = 640 + (i % 4) * 34 + (i > 3 ? 12 : 0), sz = 940 + Math.floor(i / 4) * 36;
          const h = 28 + (i % 3) * 10, gy = ctx.groundY(sx, sz);
          trees.push({ x: sx, z: sz, h, gy });
          kit.reserve({ x: sx, z: sz, r: 26 });
          // Flared concrete/foliage hyperbolic trunk (wide base -> slender waist -> wide canopy flare)
          kit.cylinder({ x: sx, z: sz, y: gy, r: 4.2, rTop: 2.0, h: h * 0.48, sides: 8, color: '#4d6c4e', lit: 0.55, reserve: false });
          kit.cylinder({ x: sx, z: sz, y: gy + h * 0.48, r: 2.0, rTop: 3.4, h: h * 0.40, sides: 8, color: '#5b566a', lit: 0.65, reserve: false });
          // Sweeping inverted-bell canopy crown + glowing violet-magenta night ring
          kit.cylinder({ x: sx, z: sz, y: gy + h * 0.88, r: 3.6, rTop: 11.2, h: 5.4, sides: 10, color: isNight ? '#c864ff' : '#8e5c8e', mat: isNight ? 'emis' : mMetal, lit: 0.85, reserve: false });
          if (!low) {
            // Radial exterior steel trellising ribs fanning out to support the canopy rim
            for (let k = 0; k < 6; k++) {
              const a = (k / 6) * Math.PI * 2;
              kit.beam({
                from: [sx + Math.cos(a) * 2.2, gy + h * 0.68, sz + Math.sin(a) * 2.2],
                to: [sx + Math.cos(a) * 11.2, gy + h * 0.88 + 5.2, sz + Math.sin(a) * 11.2],
                thick: 0.45, color: isNight ? '#e8a8ff' : '#b894b8', mat: mMetal, lit: 0.8,
              });
            }
          }
        }
        // OCBC Skyway suspended walkway bridging adjacent Supertrees
        if (!low && trees.length >= 4) {
          for (let i = 0; i < Math.min(trees.length - 1, 5); i++) {
            const A = trees[i], B = trees[i + 1];
            if (Math.hypot(A.x - B.x, A.z - B.z) < 55) {
              reservePolyLine([[A.x, A.z], [B.x, B.z]], 2.5);
              kit.beam({
                from: [A.x, A.gy + 22, A.z], to: [B.x, B.gy + 22, B.z],
                thick: 1.0, width: 2.4, color: isNight ? '#e8d0ff' : '#c4c8d0', mat: mMetal, lit: 0.85,
              });
            }
          }
        }
      }
    }

    // ---- Esplanade, Theatres on the Bay: twin faceted champagne-aluminum "durian" geodesic shells over glazed foyers
    for (const [x, z, R] of [[-276, 53, 44], [-222, 150, 40]]) {
      const r = fitRadius(ctx, x, z, R, 14, 4);
      if (r) {
        geodesicDome(kit, {
          x, z, r, h: r * 0.64, drumH: 5.5,
          shellColor: '#3a4e5e', shellMat: 'glass', ribColor: '#d8cfa8', ribMat: 'metal',
          drumColor: '#c8c4b8', diagrid: true, ribs: 16, rings: 4, oculus: false, colonnade: true, lit: 0.88,
        });
        kit.reserve({ x, z, r: r + 14 });
      }
    }

    // ---- civic district round the Padang
    { // the playing field itself
      for (let k = 1; k > 0.5; k -= 0.1) { const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => { const a = -1.07, lx = u * 150 * k, lz = v * 52 * k; return [-562 + lx * Math.cos(a) - lz * Math.sin(a), 9 + lx * Math.sin(a) + lz * Math.cos(a)]; });
        if (pts.every(p => ctx.clearOfTrack(p[0], p[1], 0, 4))) { kit.decal({ points: pts, color: '#4f8a3a' }); kit.reserve({ points: pts }); break; } }
      // Dome of the Old Supreme Court (National Gallery): neoclassical colonnade drum + ribbed verdigris dome + lantern
      const sc = built.find(b => b.r[6] === 'Old Supreme Court');
      if (sc) {
        const sds = kit.q(12, 18, 22);
        kit.cylinder({ x: sc.x, z: sc.z, y: sc.top, r: 12.2, h: 1.6, sides: sds, color: '#eae4d6', lit: 0.75, reserve: false });
        kit.cylinder({ x: sc.x, z: sc.z, y: sc.top + 1.6, r: 10.6, h: 6.8, sides: sds, color: '#dcd6c6', lit: 0.72, reserve: false });
        if (!low) {
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            kit.cylinder({ x: sc.x + Math.cos(a) * 11.4, z: sc.z + Math.sin(a) * 11.4, y: sc.top + 1.6, r: 0.42, h: 6.8, sides: 6, color: '#f2ece0', lit: 0.85, reserve: false });
          }
        }
        kit.cylinder({ x: sc.x, z: sc.z, y: sc.top + 8.4, r: 11.8, h: 1.2, sides: sds, color: '#efe9dc', lit: 0.8, reserve: false });
        kit.dome({ x: sc.x, z: sc.z, y: sc.top + 9.6, r: 11.0, h: 11.8, sides: sds, rings: 8, color: '#6b8e7d', lit: 0.75 });
        kit.cylinder({ x: sc.x, z: sc.z, y: sc.top + 21.0, r: 2.0, rTop: 1.6, h: 3.4, sides: 10, color: '#efe9dc', lit: 0.85, reserve: false });
        kit.dome({ x: sc.x, z: sc.z, y: sc.top + 24.4, r: 1.8, h: 2.2, sides: 10, rings: 4, color: '#6b8e7d', lit: 0.8 });
      }
      // Clock tower of the Victoria Theatre and Concert Hall: Palladian shaft, glowing clock faces, open belfry & dome
      const vt = built.find(b => b.r[6] && b.r[6].includes('Victoria Theatre'));
      if (vt) {
        kit.box({ x: vt.x, z: vt.z, w: 9.2, d: 9.2, h: 1.6, y: vt.top, color: '#f2eee4', lit: 0.82, reserve: false });
        const t = kit.box({ x: vt.x, z: vt.z, w: 7.8, d: 7.8, h: 22.0, y: vt.top + 1.6, color: '#ece8dc', lit: 0.82, reserve: false });
        // Recessed paired Palladian windows and louvred bell openings, below the clock.
        for (const dy of [4,14]) lancets(kit,{ x:vt.x, y:vt.top+dy, z:vt.z, w:7.8, d:7.8,
          centres:[-1.38,1.38], span:1.96, h:7.5, spring:6.42, slats:dy===14 });
        kit.box({ x: vt.x, z: vt.z, w: 8.8, d: 8.8, h: 1.2, y: t.top, color: '#f4f0e6', lit: 0.88, reserve: false });
        // Clock housing + illuminated clock faces
        const ck = kit.box({ x: vt.x, z: vt.z, w: 7.4, d: 7.4, h: 6.4, y: t.top + 1.2, color: '#f0ece2', lit: 0.88, reserve: false });
        kit.box({ x: vt.x, z: vt.z, w: 7.7, d: 3.8, h: 3.8, y: t.top + 2.5, color: isNight ? '#fff0c4' : '#f8f6ee', mat: isNight ? 'emis' : 'solid', reserve: false });
        kit.box({ x: vt.x, z: vt.z, w: 3.8, d: 7.7, h: 3.8, y: t.top + 2.5, color: isNight ? '#fff0c4' : '#f8f6ee', mat: isNight ? 'emis' : 'solid', reserve: false });
        kit.dome({ x: vt.x, z: vt.z, y: ck.top, r: 4.4, h: 6.8, sides: 12, rings: 6, color: '#6b8e7d', lit: 0.78 });
        kit.cylinder({ x: vt.x, z: vt.z, y: ck.top + 6.6, r: 0.28, rTop: 0.08, h: 3.6, sides: 6, color: '#dfd6be', mat: mMetal, lit: 0.9, reserve: false });
      }
      // St Andrew's Cathedral: buttressed neo-Gothic white bell tower, corner pinnacles & tall octagonal needle spire
      const buildSpire = (x, z, y0, rot) => {
        const { pt } = localFrame(x, y0, z, rot);
        const t = kit.box({ x, z, w: 9.2, d: 9.2, h: 22, y: y0, rot, color: '#f4f2ec', lit: 0.9, reserve: false });
        lancets(kit,{ x, y:y0+8.5, z, w:9.2, d:9.2, rot, centres:[-1.52,1.52],
          span:2.22, h:11.9, spring:8, pointed:true, slats:true, stone:'#f5f3ed', trim:'#dad8d2' });
        kit.box({ x, z, w: 10.2, d: 10.2, h: 1.4, y: t.top, rot, color: '#ebe8e0', lit: 0.92, reserve: false });
        if (!low) {
          for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
              const [px, , pz] = pt(sx * 4.5, 0, sz * 4.5);
              kit.box({ x: px, y: y0, z: pz, w: 1.8, d: 1.8, h: 25.4, rot, color: '#f6f4ee', lit: 0.92, reserve: false });
              kit.cylinder({ x: px, y: y0 + 25.4, z: pz, r: 0.9, rTop: 0.12, h: 4.6, sides: 6, color: '#f6f4ee', lit: 0.95, reserve: false });
            }
          }
        }
        kit.cylinder({ x, z, y: t.top + 1.4, r: 4.8, rTop: 0.22, h: 25.5, sides: 8, color: '#f6f4ee', lit: 0.94, reserve: false });
      };
      const ca = built.find(b => b.r[6] === "Saint Andrew's Cathedral");
      if (ca) {
        buildSpire(ca.x, ca.z, ca.top, ca.rot);
      } else {
        const x = -647, z = -184;
        if (ctx.clearOfTrack(x, z, 30, 3)) {
          const n = kit.building({ x, z, w: 22, d: 60, h: 20, rot: 1.4, style: 'stone', color: '#f4f2ec', roof: 'gable', roofColor: '#8f8f8c', lit: 0.8 });
          reserveRect(x, z, 24, 62, 1.4);
          buildSpire(x, z, n.top, 1.4);
        }
      }
      const c10 = ctx.corner(10), sP = c10 ? c10.s - 150 : 2400;
      kit.trackStand({ s: sP, side: 'L', len: 170, rows: 20, roof: false });
    }

    // ---- Anderson Bridge: the steel arches either side of the road where the track crosses the river
    {
      const c = ctx.corner(13) || { s: 3023 }, n = path.n, L = path.length || n * path.ds;
      let sB = c.s - 60, best = 1e9; for (let s = c.s - 140; s < c.s + 40; s += 4) { const i = Math.round(s / path.ds) % n, d = Math.hypot(path.px[i] + 557, path.pz[i] - 379); if (d < best) { best = d; sB = s; } }
      for (const sd of ['L', 'R']) {
        const N = 8; let prev = null;
        for (let k = 0; k <= N; k++) { const p = ctx.behindWall(sB - 35 + 70 * k / N, sd, 1.4), y = ctx.groundY(p.x, p.z) + 0.8 + 7.5 * Math.sin(Math.PI * k / N), q = [p.x, y, p.z];
          if (prev) kit.beam({ from: prev, to: q, thick: 0.8, color: '#dfe6e8', lit: 0.9, overTrack: true });
          if (k > 0 && k < N) kit.beam({ from: [p.x, ctx.groundY(p.x, p.z), p.z], to: q, thick: 0.35, color: '#dfe6e8', lit: 0.9, overTrack: true });
          kit.reserve({ x: p.x, z: p.z, r: 22 });
          prev = q; }
      }
    }

    // ---- East Coast Parkway: Benjamin Sheares Bridge and the viaduct above the track
    {
      const datum = path.py ? path.py[0] : ctx.groundY(path.px[0], path.pz[0]);
      elevated(ctx, ECP, { width: 30, datum, y: (s, p) => 13 + 16 * s01((p.x - 760) / 260), step: 16, pier: 48, pierThick: 2.4, pierWidth: 12, parapet: 1.1, color: '#8f8f8c', under: '#b4b2ac', lit: 0.45 });
      elevated(ctx, HELIX, { width: 6, datum, y: 5, step: 10, pier: 40, pierThick: 1, parapet: 1.2, color: '#b8bcc0', under: '#8a8e92', railColor: isNight ? '#c0a0ff' : '#c8ccd0', lit: 0.9 });
      reservePolyLine(ECP, 16);
      reservePolyLine(HELIX, 4);
    }
  },
};
