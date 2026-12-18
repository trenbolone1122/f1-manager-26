// Las Vegas Strip Circuit. What makes it Las Vegas: the Sphere inside turns 5 to 9, the run down Las Vegas Boulevard
// between the resort towers (Wynn and Encore, Palazzo, Venetian with its campanile, Treasure Island, Harrah's, The LINQ
// and the High Roller wheel behind it, Flamingo, Caesars Palace, the Bellagio and its fountain lake, the half-size
// Eiffel Tower of Paris Las Vegas, Planet Hollywood, The Cosmopolitan), then Harmon Avenue back to the pit building.
// Every block is its OpenStreetMap footprint and tagged height, projected with the circuit's own georeference.
// Owner: f1_places_artist_b.
import { fabric, nameOn, nearest, exactClear, rect, inPoly } from './b-common.js';
import { observationWheel, roofPlant, towerCrown, localFrame, matOf } from '../landmark-kit.js';

// x, z, across, along, heading, height, name
const FABRIC = [
// @gen --dist 430 --min 420 --max 330 --skip w976405284,w27831699,w43875964,w364846544,w402543930,w1198427833 --emit
  [-769,43,130,270,3.07,18,"Caesars Palace Hotel and Cas"],[-1094,40,90,170,3.07,18,"Caesars Palace Hotel and Cas"],[-912,-20,75,165,1.50,18,"Caesars Palace Hotel and Cas"],[-975,489,174,321,-1.36,11,"Bellagio"],[-1049,647,104,120,-1.36,11,"Bellagio"],[-807,385,50,179,0.21,11,"Bellagio"],[-353,779,285,322,1.57,20,"Miracle Mile Shops"],
  [40,-572,301,303,3.13,15,"Venetian Expo"],[-481,-1181,80,514,1.32,11,"Fashion Show Mall"],[-353,-1205,30,309,1.32,11,"Fashion Show Mall"],[-608,-1158,30,279,1.32,11,"Fashion Show Mall"],[-253,-549,217,315,3.11,15,"The Venetian Las Vegas"],[-143,-819,140,146,1.59,18,"The Palazzo"],[-49,-790,40,90,-3.13,18,"The Palazzo"],
  [-194,-736,25,130,1.59,18,"The Palazzo"],[-172,-901,25,110,1.59,18,"The Palazzo"],[-202,327,65,254,1.32,18,"Horseshoe Las Vegas Hotel & "],[-286,355,30,155,1.32,18,"Horseshoe Las Vegas Hotel & "],[-130,297,30,120,1.32,18,"Horseshoe Las Vegas Hotel & "],[-838,-270,59,508,-1.56,11,"The Forum Shops at Caesars"],[-824,-201,79,95,-1.56,11,"The Forum Shops at Caesars"],
  [-1001,-224,30,179,-1.56,11,"The Forum Shops at Caesars"],[-1048,1120,214,235,1.60,20,"Aria Resort & Casino"],[-903,1056,60,194,0.03,20,"Aria Resort & Casino"],[-1089,1259,60,175,1.60,20,"Aria Resort & Casino"],[-844,937,65,120,0.03,20,"Aria Resort & Casino"],[78,-1109,130,166,-0.44,10],[53,-221,129,304,-1.58,15,"Caesars Forum"],
  [160,-315,60,90,-1.58,15,"Caesars Forum"],[-80,-790,30,84,1.06,196,"Palazzo Tower"],[-90,-839,20,45,-0.51,196,"Palazzo Tower"],[-126,-773,20,45,-0.51,196,"Palazzo Tower"],[-93,-869,15,35,-0.51,196,"Palazzo Tower"],[-230,1036,92,95,1.57,18,"Marriott's Grand Chateau"],[-361,503,170,303,-1.57,11,"Paris Las Vegas"],
  [-772,757,111,320,1.54,15],[-163,874,31,130,-1.57,18,"Elara,a Hilton Grand Vacati"],[-123,905,31,50,-1.57,18,"Elara,a Hilton Grand Vacati"],[144,-830,80,164,1.29,15],[240,-977,30,256,-0.28,15],[212,-1077,40,79,1.29,15],[291,-1166,25,115,-0.28,15],
  [-465,-896,100,191,-1.68,15,"Treasure Island Hotel and Ca"],[-405,-826,25,105,-1.68,15,"Treasure Island Hotel and Ca"],[-661,996,80,121,-0.15,18,"The Shops at Crystals"],[-746,973,50,95,-1.72,18,"The Shops at Crystals"],[-430,-304,107,154,-1.62,15,"Harrah's Las Vegas"],[-325,-286,59,61,-0.05,15,"Harrah's Las Vegas"],[-248,-530,30,137,-1.59,145,"Venetian Tower"],
  [-158,-480,25,25,-0.02,145,"Venetian Tower"],[-182,-556,25,25,-0.02,145,"Venetian Tower"],[-156,-581,25,25,-0.02,145,"Venetian Tower"],[-181,-503,20,30,-1.59,145,"Venetian Tower"],[-514,29,35,204,0.01,18,"Flamingo Las Vegas"],[-412,136,20,167,1.58,18,"Flamingo Las Vegas"],[-482,-31,30,85,0.01,18,"Flamingo Las Vegas"],
  [341,-734,116,129,1.74,15],[177,-1325,96,264,-2.00,10,"Encore"],[206,-1234,45,154,-2.00,10,"Encore"],[319,-1342,55,119,-2.00,10,"Encore"],[148,-1405,25,214,-2.00,10,"Encore"],[-289,1594,116,235,-0.80,8,"Hotel MGM Grand Las Vegas"],[-445,1660,80,126,0.77,8,"Hotel MGM Grand Las Vegas"],
  [-151,1482,65,120,-0.80,8,"Hotel MGM Grand Las Vegas"],[-197,1610,35,155,-0.80,8,"Hotel MGM Grand Las Vegas"],[-447,-151,49,176,-1.60,18,"The LINQ Hotel + Experience"],[-398,-202,54,80,-1.60,18,"The LINQ Hotel + Experience"],[-313,-173,20,90,-1.60,18,"The LINQ Hotel + Experience"],[-234,1036,25,30,3.14,131],[-262,1001,20,20,1.57,131],
  [-211,1052,20,20,1.57,131],[-257,1062,20,20,1.57,131],[-247,1016,10,31,1.57,131],[109,-1106,19,125,0.16,187,"Wynn Las Vegas"],[113,-1022,19,30,0.16,187,"Wynn Las Vegas"],[77,-1194,15,40,0.16,187,"Wynn Las Vegas"],[-255,-397,44,135,1.55,99,"Venezia Tower"],
  [-307,-445,30,49,3.12,99,"Venezia Tower"],[-202,-443,30,49,3.12,99,"Venezia Tower"],[291,-409,71,110,0.00,25,"Wynn Employee Parking"],[270,-526,31,125,0.00,25,"Wynn Employee Parking"],[-936,404,25,131,-1.57,120,"Bellagio Las Vegas"],[-880,442,20,50,-3.14,120,"Bellagio Las Vegas"],[-881,367,20,50,-3.14,120,"Bellagio Las Vegas"],
  [-506,-884,20,106,-1.60,112],[-430,-833,20,20,-1.60,112],[-755,1344,81,235,-1.89,11,"Park MGM"],[-761,1419,66,90,-1.89,11,"Park MGM"],[-656,1315,35,95,-1.89,11,"Park MGM"],[-855,767,15,160,-1.76,184,"The Cosmopolitan Chelsea Tow"],[-832,784,10,80,-1.76,184,"The Cosmopolitan Chelsea Tow"],
  [-885,751,5,85,-1.76,184,"The Cosmopolitan Chelsea Tow"],[-819,-501,20,124,-1.60,102],[-369,-179,25,99,-0.02,70,"The LINQ Hotel & Casino - A "],[-313,-173,20,89,-1.60,70,"The LINQ Hotel & Casino - A "],[-425,-202,20,54,-0.02,70,"The LINQ Hotel & Casino - A "],[-279,-142,20,40,-0.02,70,"The LINQ Hotel & Casino - A "],[-398,-219,20,35,-1.60,70,"The LINQ Hotel & Casino - A "],
  [676,-366,25,394,0.00,14],[701,-209,25,80,0.00,14],[659,-481,10,155,0.00,14],[659,-321,10,135,0.00,14],[-433,741,15,55,-3.14,122,"Planet Hollywood Las Vegas R"],[-418,779,15,40,-3.14,122,"Planet Hollywood Las Vegas R"],[-418,704,15,40,-3.14,122,"Planet Hollywood Las Vegas R"],
  [-405,674,10,50,-3.14,122,"Planet Hollywood Las Vegas R"],[-405,807,10,45,-3.14,122,"Planet Hollywood Las Vegas R"],[-668,730,45,56,1.55,184,"The Cosmopolitan of Las Vega"],[-343,477,35,35,0.01,112,"Le Boulevard At Paris"],[-401,117,20,145,1.57,83],[-482,62,25,89,-3.14,83],[-134,747,72,188,-3.14,30,"Miracle Mile Shops and Plane"],
  [-170,869,21,140,1.57,183],[1184,766,75,195,0.07,10,"Virgin Hotels Las Vegas,Cur"],[1090,860,80,115,-1.50,10,"Virgin Hotels Las Vegas,Cur"],[993,839,55,75,-1.50,10,"Virgin Hotels Las Vegas,Cur"],[-452,191,31,161,1.56,36,"Vanderpump"],[-485,170,10,86,1.56,36,"Vanderpump"],[-487,-704,88,139,1.54,12,"Treasure Island Self Parking"],
  [-785,166,38,128,1.54,111,"Augustus Tower"],[-230,1036,92,95,1.57,18],[-208,282,25,207,-1.60,80],[-207,338,30,86,-0.03,80],[-377,-116,15,325,-1.58,13],[-495,-99,20,90,-1.58,13],[-390,-104,10,80,-1.58,13],
  [-472,-127,5,135,-1.58,13],[-718,784,55,105,1.55,50,"The Cosmopolitan Boulevard T"],[-926,-1,30,164,-1.61,133,"Palace Tower"],[-151,502,92,179,0.00,30,"Paris Self Parking"],[-287,338,91,136,1.54,18],[-666,-877,125,141,-0.02,13,"Treasure Island Self Parking"],[9,1028,25,59,-0.79,145,"The Signature at MGM Grand T"],
  [-492,1188,36,176,-0.02,13],[-521,1238,20,86,-0.02,13],[-519,1135,20,70,-0.02,13],[68,163,65,91,1.55,13,"The Westin Las Vegas Hotel"],[131,162,30,35,1.55,13,"The Westin Las Vegas Hotel"],[79,203,15,46,1.55,13,"The Westin Las Vegas Hotel"],[-1085,-109,92,198,-1.60,24,"Caesars Palace Self Parking"],
  [-886,1337,20,110,-1.58,110,"Park MGM"],[-896,-874,138,153,3.01,15,"Treasure Island Self Parking"],[-170,1189,76,147,-1.57,18,"MGM Grand Self Parking"],[-518,-2,44,119,-3.13,18],[-956,1059,15,96,3.13,183],[-944,1117,10,41,3.13,183],[-948,1003,15,20,-1.58,183],
  [-966,1059,5,56,3.13,183],[-459,-20,20,76,0.01,83],[-419,-59,20,60,1.58,83],[-336,-298,25,30,2.87,109],[-291,-337,20,20,-1.84,109],[-306,-264,20,20,-1.84,109],[-314,-323,15,20,2.87,109],
  [-321,-278,15,20,2.87,109],[-855,609,73,179,-1.57,10,"Bellagio Self Parking Garage"],[-695,1178,31,36,-2.22,164,"Waldorf Astoria Las Vegas"],[-665,1188,21,25,-2.22,164,"Waldorf Astoria Las Vegas"],[-710,1150,15,20,-2.22,164,"Waldorf Astoria Las Vegas"],[-455,-427,35,83,-3.07,13,"Best Western Plus Casino Roy"],[-429,-444,20,34,-3.07,13,"Best Western Plus Casino Roy"],
  [-413,-396,15,44,1.64,13,"Best Western Plus Casino Roy"],[-478,-408,15,39,-3.07,13,"Best Western Plus Casino Roy"],[289,504,20,94,0.01,36,"Ellis Island Hotel"],[323,464,15,49,1.58,36,"Ellis Island Hotel"],[324,543,15,49,1.58,36,"Ellis Island Hotel"],[-637,-707,73,141,3.12,14,"Mirage Self Parking"],[-922,-105,93,123,-1.60,24,"Caesars Palace Self Parking"],
  [-171,1329,98,125,0.00,21,"MGM Grand Garden Arena"],[-422,369,23,116,-1.57,80],[-439,80,40,64,-1.37,8],[-401,-32,25,55,-1.37,8],[-454,42,30,40,-2.94,8],[167,1355,115,132,0.01,13,"MGM Grand Conference Center"],[-377,1136,24,86,1.55,63,"Hilton Vacation Club Polo To"],
  [-410,1114,20,20,1.55,63,"Hilton Vacation Club Polo To"],[-344,1115,20,20,1.55,63,"Hilton Vacation Club Polo To"],[-411,1158,20,20,1.55,63,"Hilton Vacation Club Polo To"],[-344,1159,20,20,1.55,63,"Hilton Vacation Club Polo To"],[-930,155,35,110,-1.60,107,"Octavius Tower"],[-132,337,94,129,1.51,18],[7,1104,25,59,2.37,145,"The Signature at MGM Grand T"],
  [454,713,31,177,2.42,11],[-219,-1206,60,61,-0.02,13],[-171,-1205,30,35,1.55,13],[-233,-1155,25,41,-0.02,13],[-895,939,15,92,-0.26,163],[-886,944,5,56,-0.26,163],[-912,966,5,51,-0.26,163],
  [-897,910,5,46,-0.26,163],[-311,766,44,115,-2.01,20,"PH Live"],[-328,796,25,40,-2.01,20,"PH Live"],[-305,734,20,50,-2.01,20,"PH Live"],[-723,1196,97,119,-0.00,13,"Aria and Mandarin Self Parki"],[-306,-52,51,74,-1.48,13],[-391,-78,15,79,-1.48,13],
  [-237,-84,10,70,-1.48,13],[-49,-328,50,178,1.56,13,"Employee Parking Lot"],[-232,-294,82,95,-0.01,24,"Harrah's Self Parking"],[345,336,24,70,-3.13,56],[323,311,19,30,-3.13,56],[88,157,18,134,-1.60,56],[-7,1188,28,58,-0.79,145,"The Signature at MGM Grand T"],
  [-248,-207,40,115,1.55,21,"The LINQ Self Parking"],[-214,-159,45,55,3.13,21,"The LINQ Self Parking"],[-249,-150,25,35,3.13,21,"The LINQ Self Parking"],[53,-1253,74,142,-1.87,13],[995,-410,50,122,3.01,24,"Elysian at Hughes Center"],[947,-388,15,40,-1.70,24,"Elysian at Hughes Center"],[-246,145,51,118,1.55,30,"Flamingo Self Parking"],
  [354,-8,15,44,-2.41,18],[279,-17,10,56,2.30,18],[335,16,15,34,-2.41,18],[296,14,10,40,2.30,18],[270,15,10,25,-2.41,18],[-200,-1136,42,128,-0.49,13],[-964,645,26,121,3.14,18,"Bellagio Spa Tower"],
  [608,409,46,80,-1.86,11,"Tuscany Suites & Casino"],[532,365,25,40,-1.86,11,"Tuscany Suites & Casino"],[674,-479,37,165,0.01,5],[675,-323,37,145,0.00,8],[-661,899,44,60,3.01,13,"Arte Museum Las Vegas"],[-644,866,10,29,-1.71,13,"Arte Museum Las Vegas"],[-123,900,41,50,-1.57,16],
  [-210,884,10,125,-1.57,16],[879,-357,55,80,-3.13,24],[847,-372,10,70,-3.13,24],[831,-399,20,25,-3.13,24],[147,424,51,86,0.00,13,"Caesars Entertainment Studio"],[-282,1165,50,112,0.00,13],[374,136,10,59,-0.78,18],
  [362,106,10,44,-0.78,18],[301,126,10,39,-2.35,18],[322,105,10,39,-2.35,18],[330,325,48,83,0.01,13,"Platinum Hotel and Spa"],[-805,-57,26,39,-2.12,71,"Forum Tower"],[-769,-50,20,20,-0.55,71,"Forum Tower"],[-823,-80,15,15,-0.55,71,"Forum Tower"],
  [684,-209,59,81,0.00,14],[-493,880,44,46,-0.01,11,"Harmon Corner"],[-481,913,19,20,-0.01,11,"Harmon Corner"],[-519,875,10,36,-0.01,11,"Harmon Corner"],[-463,868,15,20,-0.01,11,"Harmon Corner"],[986,905,77,89,-1.57,27,"Virgin Hotel self parking"],[-693,1038,26,42,-0.04,132,"Veer Towers East"],
  [-673,1189,20,85,-1.90,11,"Twist by Pierre Gagnaire"],[-755,1113,20,70,-1.90,11,"Twist by Pierre Gagnaire"],[-628,1172,20,40,-0.33,11,"Twist by Pierre Gagnaire"],[350,1013,11,97,1.57,30],[347,1002,11,31,1.57,30],[306,1023,11,20,1.57,30],[388,1023,11,20,1.57,30],
  [294,-329,43,75,-1.56,13],[-751,1038,27,45,-0.02,132,"Veer Towers West"],[-474,385,16,114,1.57,13],[-508,367,21,45,1.57,13],[-964,643,26,75,3.14,120],[-123,1043,25,79,0.01,27,"The Carriage House"],[-111,355,62,100,-1.60,18],
  [-738,-1120,56,158,-1.72,13,"Fashion Show Mall Self Parki"],[-848,923,16,68,1.89,100],[-858,915,5,44,1.89,100],[-489,1131,64,75,1.57,8],[444,37,15,54,-2.39,18],[372,34,10,56,2.32,18],[387,64,15,35,2.32,18],
  [424,60,15,29,-2.39,18],[448,71,10,25,2.32,18],[-417,1383,40,105,-1.59,40],[-1023,802,9,83,1.50,174],[-1023,795,5,44,1.50,174],[-955,326,65,91,-1.57,18,"\"O\" Theatre"],[-408,-327,19,64,-0.02,72],
  [997,-281,56,120,3.14,14],[332,1128,20,92,1.57,49],[345,-179,19,86,-1.60,36],[312,-137,20,41,2.77,36],[333,-150,10,21,2.77,36],[296,-149,10,20,1.20,36],[-1009,1040,21,86,-1.35,65],
  [-1001,1052,5,55,-1.35,65],[-260,194,39,136,-1.59,8,"The Cromwell Self Parking"],[-476,1128,20,60,-0.01,11],[-514,1135,15,65,-0.01,11],[-496,1105,15,20,-1.58,11],[-732,732,25,67,1.57,37],[-18,336,56,65,-1.60,18,"Caesars Employment Center"],
  [500,1122,20,108,1.56,13,"Wyndham Grand Desert"],[547,1075,15,75,3.13,13,"Wyndham Grand Desert"],[-449,795,21,43,-1.12,80],[-449,688,21,43,-2.01,80],[677,-61,38,98,0.01,14],[528,-153,19,77,3.12,36],[-1042,786,9,51,1.66,165],
  [-1016,791,5,41,1.66,165],[-1069,796,5,36,1.66,165],[478,98,15,41,3.12,18],[529,42,10,54,1.55,18],[508,101,15,36,3.12,18],[536,73,10,39,1.55,18],[553,58,15,21,3.12,18],
  [-927,966,16,41,-0.70,65],[-922,1005,10,51,-0.70,65],[-927,990,15,16,0.87,65],[471,1031,20,49,2.35,13,"Wyndham Grand Desert"],[505,1019,15,20,-2.37,13,"Wyndham Grand Desert"],[457,1062,15,15,-2.37,13,"Wyndham Grand Desert"],[457,1084,15,15,-2.37,13,"Wyndham Grand Desert"],
  [524,1018,15,15,-2.37,13,"Wyndham Grand Desert"],[559,177,10,45,-0.83,18],[569,115,15,20,0.75,18],[499,182,10,25,0.75,18],[548,114,10,25,-0.83,18],[-805,62,21,44,-0.04,52,"Julius Tower"],[-812,89,10,21,1.53,52,"Julius Tower"],
  [-768,5,28,62,1.55,40,"NOBU Hotel Las Vegas"],[175,1188,32,104,-1.57,13],[288,409,39,50,-3.13,9,"Ellis Island Casino"],[1001,830,21,120,-1.57,49],[189,159,39,57,3.12,4],[264,-110,18,53,-0.01,36],[-819,-5,15,73,2.99,45,"Julius Tower Extension"],
  [-829,-7,5,54,2.99,45,"Julius Tower Extension"],[357,841,9,54,2.63,14],[390,801,9,39,2.63,14],[333,861,14,15,2.63,14],[408,-156,18,68,-0.02,36],[481,-153,18,70,3.11,36],[157,-1194,56,74,1.28,13,"Awakening Theater"],
  [336,409,50,53,0.01,4,"Ellis Island Parking"],[-839,724,25,68,-1.60,40],[331,-90,20,57,-1.90,36],[-122,1120,28,48,-1.58,36],[-512,1223,26,54,2.68,8],[-524,1266,21,25,2.68,8],[-523,1206,10,25,2.68,8],
  [479,-54,19,80,-0.03,36],[573,-90,13,121,1.55,36],[914,-248,38,39,0.75,63,"Wells Fargo Tower"],[-369,-408,35,52,-3.11,18],[-424,-502,22,69,1.55,9],[-300,-925,25,34,-0.47,9],[803,1038,47,69,-3.14,18],
  [736,-456,31,64,-0.78,10],[573,-173,18,57,1.55,36],[530,-37,19,76,-0.03,36],[-635,668,11,25,-1.92,9],[375,-98,18,62,-0.03,36],[517,543,20,76,-1.57,11],[-404,-285,21,87,1.56,9],
  [-856,747,10,119,1.33,9],[-893,725,16,35,1.33,9],[-815,747,10,20,1.33,9],[357,842,5,55,2.63,14],[382,810,10,25,2.63,14],[-503,1386,60,64,-1.59,10],[-207,8,13,111,0.00,56,"Hilton Grand Vacations at th"],
  [738,-533,32,64,0.80,10],[706,29,21,43,-1.48,70],[700,17,5,34,-1.48,70],[432,-42,19,61,1.11,36],[-1008,816,12,55,1.28,140],[-202,1128,27,73,1.57,9],[263,-194,18,35,3.13,36],
  [425,536,19,76,1.58,11],[370,826,9,75,2.52,14],[-342,-918,20,30,-0.36,9],[573,-124,18,57,1.55,36],[370,-145,20,44,1.54,36],[-54,1329,26,30,-2.43,4],[-57,1365,20,26,-0.86,4],
  [-37,1424,10,25,-2.43,4],[-61,1282,10,26,-0.86,4],[545,487,20,75,-3.13,11],[-987,790,15,20,2.72,36],[-967,831,15,20,2.72,36],[663,82,20,38,-2.73,70],[655,93,5,33,-2.73,70],
  [-962,326,36,67,3.14,21],[-598,114,26,43,-0.02,8,"Gordon Ramsay's Hell\u2019s Kitch"],[447,-826,45,46,1.62,9],[771,-219,34,65,-1.57,9],[427,476,21,75,-3.12,11],[439,-85,20,51,1.55,36],[617,-37,18,68,-0.00,36],
  [444,-176,17,42,-1.60,36],[618,-135,17,55,-0.01,36],[-501,526,27,31,-1.57,24],[-438,533,21,25,1.37,9],[-473,542,10,21,2.94,9],[-409,555,10,21,2.94,9],[-487,1340,31,89,1.55,11],
  [399,480,19,77,-3.14,11],[201,-669,24,40,3.11,9],[-667,-503,41,41,-0.98,9],[719,789,13,103,0.00,18],[-663,298,9,41,1.81,14],[-710,302,4,72,1.81,14],[-729,714,15,64,1.56,8],
  [-786,723,15,39,1.56,8],[573,-55,18,57,-1.59,36],[72,887,24,49,0.00,9,"Elite Medical Center"],[398,390,20,75,0.01,11],[747,-362,39,39,0.48,9],[443,-131,18,41,1.54,36],[517,430,20,77,-1.56,11],
  [454,317,20,77,-1.57,11],[768,-308,40,40,-2.41,9],[455,352,20,73,1.57,11],[918,-446,31,68,-1.58,9],[367,827,12,61,2.53,14],[411,793,13,54,-3.08,14],[-488,1259,32,46,-1.56,11,"Fatburger"],
  [-495,1278,5,31,-1.56,11,"Fatburger"],[-47,931,25,32,1.57,9],[44,1241,18,49,3.02,36],[572,-13,18,51,-1.49,36],[769,-48,33,63,2.43,9],[-864,437,5,30,3.14,14],[-864,371,5,30,3.14,14],
  [-859,452,5,30,3.14,14],[-859,412,10,16,-1.57,14],[618,178,33,60,1.51,9,"Lawry's The Prime Rib"],[946,-556,28,67,1.54,9,"Wynn Resorts Employment Cent"],[-888,705,16,47,1.57,46],[-892,527,32,41,-1.57,18,"Bellagio Conservatory & Bota"],[714,704,14,61,0.00,18],
  [-23,602,19,78,1.58,9],[-237,90,9,45,1.68,8],[-192,88,14,25,1.68,8],[-284,72,9,25,1.68,8],[200,-1123,37,47,-1.87,9,"Encore Theater"],[-518,309,18,36,-1.12,10],[-505,30,17,25,-1.56,30],
  [34,-1417,5,102,2.62,9],[40,-1358,15,25,2.62,9],[39,-1411,10,25,2.62,9],[90,-1440,10,25,2.62,9],[80,-1458,15,15,2.62,9],[-1020,377,26,56,0.03,9],[-1041,388,15,16,1.60,9],
  [-1039,365,10,20,0.03,9],[-54,402,19,34,2.41,5],[-33,390,10,24,-2.31,5],[-478,1221,19,41,0.07,11],[505,515,19,43,-1.57,11],[-477,271,13,57,-1.54,10],[910,-144,25,45,2.34,18],
  [903,-158,5,35,2.34,18],[-448,-369,12,58,1.55,8],[755,345,19,62,-0.00,9,"Fortune Hotel & Suites"],[772,322,14,15,-0.00,9,"Fortune Hotel & Suites"],[760,309,10,19,1.57,9,"Fortune Hotel & Suites"],[-987,790,15,20,2.72,9,"Vdara Hotel & Spa"],[-967,831,15,20,2.72,9,"Vdara Hotel & Spa"],
  [-522,274,23,28,0.18,9,"Ole Red"],[336,858,23,30,2.42,11],[865,-9,43,44,0.84,9],[-269,1375,34,43,-1.57,14],[-661,161,27,27,-2.32,10,"Absinthe"],[391,775,10,48,0.06,14],[330,847,14,50,-1.27,8],
  [-624,1232,33,39,1.58,10,"CVS Pharmacy"],[721,860,14,61,-1.57,18],[398,318,21,42,-3.14,11],[790,1121,19,70,-3.14,18],[847,802,18,67,-1.00,11],[788,80,41,43,-0.75,9],[745,724,16,55,-3.13,11],
  [666,718,10,71,-3.14,9],[385,831,20,78,-0.56,11],[448,-370,17,41,1.82,9],[775,821,16,63,2.13,11],[-863,1183,29,49,-0.58,9,"Park MGM Tram Station"],[669,807,10,80,-3.14,9],[427,392,20,43,0.01,11],
  [500,457,18,43,1.57,11],[-501,1303,23,63,1.55,5,"Walgreens"],[-272,1268,30,36,0.00,9],[788,672,9,76,2.13,18],[785,844,15,63,-0.99,11],[804,738,16,56,0.00,11],[746,785,14,48,0.01,18],
  [455,391,19,43,0.01,11],[-1023,802,9,83,1.50,9,"Vdara Hotel & Spa"],[-1023,795,5,44,1.50,9,"Vdara Hotel & Spa"],[483,392,19,43,0.01,11],[-167,-228,17,74,0.01,9,"Harrah's & The LINQ"],[-789,423,19,34,0.00,18],[-172,80,17,74,0.01,9,"Caesar's Palace/Flamingo"],
  [829,781,16,55,2.14,11],[-153,152,11,59,-0.12,9,"Battista's Hole in the Wall"],[899,763,10,128,-0.00,5],[-673,188,13,43,1.55,8],[691,721,7,84,-0.00,9],[-470,-220,22,22,-2.38,9],[755,416,20,46,3.14,9],
  [-847,1201,15,36,2.60,9],[-52,-1022,19,26,1.98,9],[1000,-433,28,49,3.14,4],[445,154,18,38,-0.83,9,"The Meridian"],[-73,503,12,74,-0.01,9,"Horseshoe/Paris Las Vegas"],[-642,1382,26,41,0.78,11,"Eataly"],[-471,319,8,50,-1.55,10],
  [850,673,17,45,-3.14,11],[-771,-831,30,33,1.56,9],[-488,1175,15,44,1.57,8],[849,727,16,46,-3.14,11],[-924,716,22,40,0.00,9],[958,-242,14,21,-2.36,9],[957,-263,14,21,-2.36,9],
  [-1042,786,9,51,1.66,9,"Vdara Hotel & Spa"],[-1016,791,5,41,1.66,9,"Vdara Hotel & Spa"],[-1069,796,5,36,1.66,9,"Vdara Hotel & Spa"],[289,-1077,25,35,-0.34,9],[-165,1405,27,34,1.57,11],[-400,-12,22,22,-1.11,11],[695,802,7,70,0.00,9],
  [506,484,20,22,-1.57,11,"Tuscany Suites Fitness Cente"],[-326,-13,23,29,-1.56,8],[-430,311,19,24,-3.11,11],[-430,267,19,23,0.02,10,"Giordano's Pizzeria"],[788,423,20,36,0.01,9],[-137,64,21,38,0.03,9],[539,1181,17,39,-1.55,9],
  [868,610,10,71,1.56,5],[869,629,10,69,1.56,5],[-153,-75,19,38,-0.01,9],[622,1058,15,36,-1.56,9],[823,689,17,28,0.00,11],[-154,200,17,37,0.01,10,"Stage Door Casino"],[-1008,816,12,55,1.28,9,"Vdara Hotel & Spa"],
  [551,213,18,31,-1.60,9,"U.S. Bank"],[539,1234,15,38,1.54,9],
// @end
];

const LAKE = [[-601, 586], [-602, 430], [-591, 310], [-597, 283], [-631, 295], [-640, 320], [-658, 317], [-660, 325], [-727, 348], [-743, 363], [-735, 395], [-751, 404], [-749, 443], [-731, 443], [-728, 452], [-730, 466], [-748, 473], [-722, 492], [-685, 563], [-646, 592], [-611, 594]];

// resorts: [part of the OSM name, facade style, colour, lettering on the tower, sign colour, colour of the lit roof band]
const RESORTS = [
  ['Encore', 'glass', '#8a5632', 'ENCORE', '#ffd9a0', '#ffb060'], ['Wynn', 'glass', '#8a5632', 'WYNN', '#ffd9a0', '#ffb060'],
  ['Palazzo', 'hotel', '#e9d6b0', 'THE PALAZZO', '#fff0c8', '#ffd890'], ['Venetian', 'hotel', '#ecd9b4', 'THE VENETIAN', '#fff0c8', '#ffd890'], ['Venezia', 'hotel', '#ecd9b4', '', '', '#ffd890'],
  ['Treasure Island', 'hotel', '#d8906c', 'TREASURE ISLAND', '#ffffff', '#ff8050'], ['Mirage', 'hotel', '#efe6d2', '', '', '#ffd890'], ['Hard Rock', 'hotel', '#efe6d2', '', '', '#c070ff'],
  ['Harrah', 'hotel', '#e6d8b8', "HARRAH'S", '#ffb0e0', '#c060ff'], ['LINQ', 'hotel', '#eceae4', 'THE LINQ', '#ffffff', '#40c0ff'],
  ['Flamingo', 'glass', '#e88aa8', 'FLAMINGO', '#ff7ab8', '#ff4f9f'], ['Cromwell', 'hotel', '#e9e2d2', 'THE CROMWELL', '#ffffff', '#ffd890'],
  ['Augustus', 'hotel', '#f0eadc', 'CAESARS PALACE', '#fff0c8', '#ffe0a0'], ['Octavius', 'hotel', '#f0eadc', '', '', '#ffe0a0'], ['Palace Tower', 'hotel', '#f0eadc', '', '', '#ffe0a0'], ['Caesars', 'hotel', '#f0eadc', '', '', ''], ['Nobu', 'hotel', '#f0eadc', '', '', ''], ['Forum', 'hotel', '#efe6d4', '', '', ''],
  ['Horseshoe', 'hotel', '#e2dccc', 'HORSESHOE', '#ffd060', '#ffb040'], ['Bellagio', 'hotel', '#eadfc6', 'BELLAGIO', '#fff0c8', '#ffe6b0'],
  ['Paris', 'hotel', '#e2d6bc', 'PARIS', '#ffe9b0', '#7fb0ff'], ['Planet Hollywood', 'hotel', '#eceae6', 'PLANET HOLLYWOOD', '#ffffff', '#ff4060'], ['Miracle Mile', 'hotel', '#d8d2c4', '', '', ''],
  ['Cosmopolitan', 'glass', '#5d7fa8', 'THE COSMOPOLITAN', '#ffffff', '#c8a0ff'], ['Chelsea', 'glass', '#5d7fa8', '', '', '#c8a0ff'], ['Boulevard', 'glass', '#5d7fa8', '', '', '#c8a0ff'],
  ['Elara', 'glass', '#3f5f8a', 'ELARA', '#ffffff', '#60a0ff'], ['Grand Chateau', 'hotel', '#d9c8a8', '', '', ''], ['Signature', 'glass', '#c9a24a', '', '', '#ffd060'],
  ['Veer', 'glass', '#d9c24a', '', '', ''], ['Aria', 'glass', '#9fb4c8', 'ARIA', '#ffffff', '#a0d0ff'], ['Vdara', 'glass', '#9fb4c8', '', '', ''], ['Crystals', 'glass', '#b7c2cc', '', '', ''],
  ['MGM', 'glass', '#3f8f6a', 'MGM GRAND', '#ffe9a0', '#60ff90'], ['Westin', 'hotel', '#d8c4a0', 'WESTIN', '#ffffff', ''], ['Platinum', 'hotel', '#d9d4c8', '', '', ''], ['Tuscany', 'stucco', '#e2c49a', '', '', ''],
  ['Fashion Show', 'hotel', '#e6e4de', '', '', ''], ['Virgin', 'hotel', '#e9e4da', '', '', '#ff3050'],
];
const resortOf = name => name ? RESORTS.find(q => name.includes(q[0])) : null;

export default {
  id: 'las-vegas',
  sources: [
    { what: 'Building footprints and heights of every resort, the Sphere, the wheel, the fountain lake (map data, ODbL)', url: 'https://www.openstreetmap.org/#map=15/36.1160/-115.1670' },
    { what: 'Official circuit page, lap description', url: 'https://www.formula.vegas/las-vegas-strip-circuit' },
    { what: 'Turn by turn guide with what stands at each corner', url: 'https://www.f1lasvegasgp.com/2026/06/the-las-vegas-strip-circuit-turn-by-turn-guide-2026/' },
    { what: 'Which resorts the track passes', url: 'https://www.caesars.com/las-vegas/explore/entertainment/where-las-vegas-f1-track-runs' },
    { what: 'Circuit guide and grandstand zones', url: 'https://www.grandprixpal.com/races/las-vegas/circuit' },
    { what: 'Lap guide', url: 'https://www.bbc.com/sport/formula1/67402152' },
    { what: 'Sphere: 157 m wide, 112 m high LED exosphere', url: 'https://en.wikipedia.org/wiki/Sphere_(venue)' },
    { what: 'High Roller: 167 m observation wheel at The LINQ', url: 'https://en.wikipedia.org/wiki/High_Roller_(Ferris_wheel)' },
  ],
  config: {
    city: 0, skyline: 0, mountains: 0.3, trees: 0, margin: 520, facades: 'strip',
    fans: ['#e10600', '#f2f2f2', '#1f2a44', '#c79a2a'],
  },
  build(ctx) {
    exactClear(ctx);
    if (ctx.quality === 'high') ctx.kit.setChunk(2400);      // the Strip is long: 1.6 km cells split every material into too many draw calls
    const GS = v => ctx.quality === 'high' ? v : 28;   // one glow size class on the lower tiers = one draw call
    const { kit, THREE, path, isNight } = ctx, low = ctx.quality === 'low';

    const mMetal = matOf(kit, 'metal'), mGlass = matOf(kit, 'glass');

    // ---- the resorts (textured hotel/stucco/glass facades everywhere — zero raw untextured 'box' podiums!)
    const built = fabric(ctx, FABRIC, {
      keep: [0.34, 0.62, 1],
      style: (r) => {
        const q = resortOf(r[6]);
        if (q) return r[5] > 27 ? q[1] : (q[1] === 'glass' ? 'hotel' : q[1]);
        return r[5] > 70 ? 'glass' : r[5] >= 12 ? 'hotel' : 'stucco';
      },
      color: (r, st, rnd) => {
        const q = resortOf(r[6]);
        if (q) return q[2];
        if (st === 'glass') return ['#6f8fb0', '#8fa6bd', '#5f7f9f'][Math.floor(rnd * 3)];
        if (st === 'stucco') return ['#d8ccb8', '#cabfa8', '#dfcfb6', '#c2b8a8'][Math.floor(rnd * 4)];
        return ['#e4dccb', '#d9cfba', '#e9e4d8', '#d2c7b2'][Math.floor(rnd * 4)];
      },
      lit: r => resortOf(r[6]) ? (r[5] > 27 ? 0.78 : 0.60) : (r[5] >= 16 ? 0.32 : 0.18),
    });
    for (const b of built) {
      const sn = Math.sin(b.rot), cs = Math.cos(b.rot);
      const cell = Math.max(14, Math.min(28, Math.min(b.w, b.d)));
      const nx = Math.max(1, Math.ceil(b.w / cell)), nz = Math.max(1, Math.ceil(b.d / cell));
      const sx = b.w / nx, sz = b.d / nz, r = 0.5 * Math.hypot(sx, sz) + 5.5;
      for (let ix = 0; ix < nx; ix++) {
        const lx = ((ix + 0.5) / nx - 0.5) * b.w;
        for (let iz = 0; iz < nz; iz++) {
          const lz = ((iz + 0.5) / nz - 0.5) * b.d;
          kit.reserve({ x: b.x + lx * cs + lz * sn, z: b.z - lx * sn + lz * cs, r });
        }
      }
    }
    for (const q of RESORTS) if (q[3] || q[5]) nameOn(ctx, built, q[0], q[3], { h: 16, color: q[4] || '#ffffff', crown: q[5] || null });

    // Architectural stepped crowns & rooftop mechanical enclosures on major Strip towers & trackside resort podiums
    if (!low) {
      const crowned = new Set();
      for (const b of built) {
        const nm = b.r[6] || '';
        const q = resortOf(nm);
        if (b.h >= 95 && Math.min(b.w, b.d) >= 16) {
          const key = q ? q[0] : `${Math.round(b.x / 80)},${Math.round(b.z / 80)}`;
          if (!crowned.has(key)) {
            crowned.add(key);
            towerCrown(kit, {
              x: b.x, y: b.top, z: b.z, w: b.w, d: b.d, rot: b.rot,
              crownH: Math.min(9, b.h * 0.065),
              color: q ? q[2] : '#d8d4ca',
              glassColor: '#3a5874',
              accentColor: (q && q[5]) ? q[5] : '#ffe0a0',
              spireH: b.h >= 160 ? 14 : 0,
              lit: 0.7,
            });
          }
        } else if (b.h >= 10 && b.h <= 26 && b.w * b.d >= 16000 && Math.abs(b.x) < 950 && Math.abs(b.z) < 1200) {
          roofPlant(kit, {
            x: b.x, y: b.top, z: b.z, w: Math.min(b.w, 120), d: Math.min(b.d, 120), rot: b.rot,
            parapet: true, parapetColor: q ? q[2] : '#cfc7b8',
            accentColor: (q && q[5]) ? q[5] : null, lit: 0.4,
          });
        }
      }
    }

    // ---- the marquees: each resort's articulated Strip pylon sign at the kerb, square to the road
    {
      const W = 22, H = 11, Y0 = 19, OFF = 15, placed = [];
      const free = (x, z) => kit.trackGap(x, z) > 2.5 && !built.some(b => inPoly(rect(b.x, b.z, b.w + 3, b.d + 3, b.rot), x, z));
      for (const q of RESORTS) {
        if (!q[3]) continue;
        let n = null; for (const b of built) if (b.r[6] && b.r[6].includes(q[0])) { const m = nearest(path, b.x, b.z); if (!n || Math.abs(m.d) < Math.abs(n.d)) n = m; }
        if (!n || Math.abs(n.d) > 340) continue;
        let spot = null;
        for (let k = 0; k < 15 && !spot; k++) {
          const sv = path.wrap(n.s + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 22), c = ctx.behindWall(sv, n.side, OFF), ax = Math.cos(c.h), az = -Math.sin(c.h);
          if (placed.some(o => o.side === n.side && Math.abs(path.wrap(o.s - sv + path.length / 2) - path.length / 2) < 90)) continue;
          if ([-1, -0.5, 0, 0.5, 1].every(t => free(c.x + ax * t * W / 2, c.z + az * t * W / 2))) spot = { s: sv, side: n.side, c };
        }
        if (!spot) continue;
        placed.push(spot);
        const { c } = spot, fx = Math.sin(c.h), fz = Math.cos(c.h), ax = Math.cos(c.h), az = -Math.sin(c.h), g = ctx.groundY(c.x, c.z), neon = q[5] || q[4] || '#ffd890';
        for (const t of [-1, 1]) {
          const px = c.x + ax * t * (W / 2 - 2.5), pz = c.z + az * t * (W / 2 - 2.5);
          kit.box({ x: px, z: pz, y: g, w: 2.8, d: 2.6, h: 2.4, rot: c.h, color: '#64666e', reserve: false });
          kit.box({ x: px, z: pz, y: g + 2.4, w: 1.65, d: 1.65, h: Y0 - 2.4, rot: c.h, color: '#383c44', mat: mMetal, reserve: false });
          if (!low) kit.box({ x: px, z: pz, y: g + Y0 - 1.4, w: 2.2, d: 2.2, h: 1.4, rot: c.h, color: '#585c66', mat: mMetal, reserve: false });
        }
        if (!low) {
          kit.box({ x: c.x, z: c.z, y: g + Y0 - 2.2, w: W - 4.0, d: 1.1, h: 0.9, rot: c.h, color: '#454952', mat: mMetal, reserve: false });
          kit.box({ x: c.x, z: c.z, y: g + Y0 + H, w: W + 1.4, d: 2.3, h: 1.1, rot: c.h, color: '#2b2e38', mat: mMetal, lit: 0.5, reserve: false });
          kit.box({ x: c.x, z: c.z, y: g + Y0 - 0.55, w: W + 0.9, d: 1.9, h: 0.55, rot: c.h, color: '#2b2e38', mat: mMetal, reserve: false });
        }
        kit.box({ x: c.x, z: c.z, y: g + Y0, w: W, d: 1.4, h: H, rot: c.h, color: '#14151b', lit: 0.5, reserve: false });
        const words = q[3].split(' '), lines = q[3].length > 9 && words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [q[3]];
        for (const dir of low ? [-1] : [-1, 1]) {
          const lx = c.x + fx * dir * 0.78, lz = c.z + fz * dir * 0.78, rot = c.h + (dir < 0 ? Math.PI : 0), lh = lines.length === 2 ? 4 : 5.6;
          lines.forEach((t, i) => kit.label({ text: t, x: lx, z: lz, y: g + Y0 + (lines.length === 2 ? (i ? 1.1 : 5.7) : 2.7), rot, w: Math.min(W - 2.4, lh * Math.max(2.2, t.length * 0.66)), h: lh, color: q[4] || '#ffffff', bg: null, glow: true }));
          // neon frame round the face
          const P = (a, y) => [lx + ax * a, g + Y0 + y, lz + az * a];
          for (const [a0, y0, a1, y1] of [[-W / 2, 0.3, W / 2, 0.3], [-W / 2, H - 0.3, W / 2, H - 0.3], [-W / 2 + 0.3, 0, -W / 2 + 0.3, H], [W / 2 - 0.3, 0, W / 2 - 0.3, H]]) kit.lightStrip({ from: P(a0, y0), to: P(a1, y1), thick: 0.55, color: neon });
        }
        if (isNight) kit.glow({ at: [c.x, g + Y0 + H + 2.5, c.z], color: neon, size: GS(34) });
        kit.reserve({ x: c.x, z: c.z, w: W + 2, d: 4, rot: c.h, pad: 5 });
      }
    }

    // ---- Sphere: 157 m wide, 112 m high LED exosphere on a ribbed architectural steel-and-glass podium ring
    {
      const x = 415, z = -500, R = 78.5, g = ctx.groundY(x, z), cy = g + 112 - R;
      const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256; const c2 = cv.getContext('2d');
      const grd = c2.createLinearGradient(0, 0, 0, 256); grd.addColorStop(0, '#1a3cff'); grd.addColorStop(0.35, '#7a2cff'); grd.addColorStop(0.62, '#ff2c8a'); grd.addColorStop(1, '#ff8a1c');
      c2.fillStyle = grd; c2.fillRect(0, 0, 512, 256);
      const rnd = ctx.rng;
      for (let i = 0; i < 26; i++) {                         // drifting bands of light, wrapped so the seam does not show
        const y = rnd() * 256, h = 8 + rnd() * 30, x0 = rnd() * 512, w = 120 + rnd() * 260, col = ['rgba(255,255,255,0.20)', 'rgba(20,10,60,0.35)', 'rgba(255,220,120,0.25)', 'rgba(60,220,255,0.25)'][Math.floor(rnd() * 4)];
        for (const ox of [-512, 0, 512]) { c2.fillStyle = col; c2.beginPath(); c2.ellipse(x0 + ox, y, w / 2, h / 2, 0, 0, 6.2832); c2.fill(); }
      }
      c2.fillStyle = 'rgba(0,0,0,0.22)'; for (let yy = 0; yy < 256; yy += 4) c2.fillRect(0, yy, 512, 1); for (let xx = 0; xx < 512; xx += 4) c2.fillRect(xx, 0, 1, 256);    // the grid of LED pucks
      const tex = new THREE.CanvasTexture(cv); tex.wrapS = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
      const geo = new THREE.SphereGeometry(R, kit.q(28, 40, 56), kit.q(14, 20, 28), 0, Math.PI * 2, 0, Math.PI * 0.64);
      const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false });
      if (!isNight) mat.color.setScalar(0.55);
      const m = new THREE.Mesh(geo, mat); m.position.set(x, cy, z); m.name = 'landmark:sphere';
      kit.object(m, { update: dt => { tex.offset.x = (tex.offset.x + dt * 0.012) % 1; }, dispose: [geo, mat, tex] });
      const podSides = kit.q(18, 28, 36);
      kit.cylinder({ x, z, y: g, r: R * 0.96, rTop: R * 0.95, h: 3.2, sides: podSides, color: '#383b44', lit: 0.35, reserve: false });
      kit.cylinder({ x, z, y: g + 3.2, r: R * 0.915, rTop: R * 0.915, h: 6.2, sides: podSides, color: '#243a4e', mat: mGlass, lit: 0.6, reserve: false });
      kit.cylinder({ x, z, y: g + 9.4, r: R * 0.945, rTop: R * 0.93, h: 1.4, sides: podSides, color: '#262930', mat: mMetal, lit: 0.45, reserve: false });
      if (!low) {
        const nButt = kit.q(12, 18, 24);
        for (let i = 0; i < nButt; i++) {
          const a = (i / nButt) * Math.PI * 2;
          const ca = Math.cos(a), sa = Math.sin(a);
          kit.beam({
            from: [x + ca * R * 0.97, g, z + sa * R * 0.97],
            to: [x + ca * R * 0.925, g + 10.6, z + sa * R * 0.925],
            thick: 1.0, width: 1.4, color: '#464b56', mat: mMetal, lit: 0.45,
          });
        }
        if (isNight) {
          kit.cylinder({ x, z, y: g + 9.1, r: R * 0.948, rTop: R * 0.948, h: 0.45, sides: podSides, color: '#b448ff', mat: 'emis', cap: false, reserve: false });
        }
      }
      kit.reserve({ x, z, r: R + 6 });
    }

    // ---- High Roller: 158 m real 3D truss observation wheel, 167 m to the top, behind The LINQ
    observationWheel(kit, {
      x: -135, z: -95, r: 79, clear: 9, rot: Math.PI / 2 + 0.15, cabins: 28,
      rimColor: isNight ? '#b468ff' : '#e6e8ec',
      nightAccent: '#a050ff',
      spokeColor: isNight ? '#caa6ff' : '#cdd4de',
      legColor: '#e2e6ec',
      cabinColor: '#f2f4f8',
      glassColor: '#4c7898',
      speed: 0.026,
      station: true,
    });

    // ---- Eiffel Tower of Paris Las Vegas: half size, 165 m, 57 m across the feet, open wrought-iron lattice & arches
    {
      const x = -493, z = 476, g = ctx.groundY(x, z), C = '#9e7744', CD = '#76562e', CG = '#c49b5e', L = 0.9, rot = 0.76;
      const { pt } = localFrame(x, g, z, rot);
      const legY = [0, 15, 29, 59];
      const legR = [26.0, 19.8, 14.4, 8.2];
      const legTh = [5.4, 4.4, 3.4];
      for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const [px, , pz] = pt(a * 26.2, 0, b * 26.2);
        kit.box({ x: px, y: g - 1, z: pz, w: 9.6, d: 9.6, h: 5.2, rot, color: '#cfc4ae', lit: 0.55, reserve: false });
        kit.box({ x: px, y: g + 4.2, z: pz, w: 8.2, d: 8.2, h: 1.4, rot, color: '#e2d9c6', lit: 0.6, reserve: false });
        for (let s = 0; s < 3; s++) {
          const r0 = legR[s], r1 = legR[s + 1];
          kit.beam({ from: pt(a * r0, legY[s], b * r0), to: pt(a * r1, legY[s + 1], b * r1), thick: legTh[s], color: C, mat: mMetal, lit: L });
          if (!low) {
            const ir0 = r0 - 3.6, ir1 = r1 - 2.6;
            kit.beam({ from: pt(a * ir0, legY[s] + 1.5, b * ir0), to: pt(a * ir1, legY[s + 1], b * ir1), thick: legTh[s] * 0.45, color: CD, mat: mMetal, lit: L });
            kit.beam({ from: pt(a * r0, legY[s] + 2, b * r0), to: pt(a * ir1, legY[s + 1], b * ir1), thick: 0.9, color: CG, mat: mMetal, lit: L });
            kit.beam({ from: pt(a * ir0, legY[s] + 2, b * ir0), to: pt(a * r1, legY[s + 1], b * r1), thick: 0.9, color: CG, mat: mMetal, lit: L });
          }
        }
      }
      if (!low) {
        const archSegs = kit.q(6, 8, 10);
        const faces = [
          (u) => [u * 18.5, 19.5],
          (u) => [u * 18.5, -19.5],
          (u) => [19.5, u * 18.5],
          (u) => [-19.5, u * 18.5],
        ];
        for (const face of faces) {
          let prev = null;
          for (let i = 0; i <= archSegs; i++) {
            const t = i / archSegs;
            const u = -1 + 2 * t;
            const ay = 10.5 + Math.sin(t * Math.PI) * 14.5;
            const [lx, lz] = face(u);
            const cur = pt(lx, ay, lz);
            if (prev) kit.beam({ from: prev, to: cur, thick: 1.55, color: CG, mat: mMetal, lit: L });
            if (i > 0 && i < archSegs && i % 2 === 0) {
              kit.beam({ from: cur, to: pt(lx * 0.88, 28.2, lz * 0.88), thick: 0.72, color: CD, mat: mMetal, lit: L });
            }
            prev = cur;
          }
        }
      }
      // 1st Observation Deck (y = 28..34)
      kit.box({ x, z, w: 38.5, d: 38.5, h: 2.2, y: g + 27.6, rot, color: CD, mat: mMetal, lit: L, reserve: false });
      kit.box({ x, z, w: 35.0, d: 35.0, h: 2.8, y: g + 29.8, rot, color: '#3b566c', mat: mGlass, lit: 0.7, reserve: false });
      kit.box({ x, z, w: 39.8, d: 39.8, h: 1.3, y: g + 32.6, rot, color: CG, mat: mMetal, lit: L, reserve: false });
      if (isNight) kit.box({ x, z, w: 39.2, d: 39.2, h: 0.55, y: g + 29.3, rot, color: '#ffd990', mat: 'emis', reserve: false });

      // 2nd Observation Deck (y = 58..62.5)
      kit.box({ x, z, w: 22.8, d: 22.8, h: 1.8, y: g + 57.6, rot, color: CD, mat: mMetal, lit: L, reserve: false });
      kit.box({ x, z, w: 19.6, d: 19.6, h: 2.0, y: g + 59.4, rot, color: '#3b566c', mat: mGlass, lit: 0.7, reserve: false });
      kit.box({ x, z, w: 23.8, d: 23.8, h: 1.0, y: g + 61.4, rot, color: CG, mat: mMetal, lit: L, reserve: false });
      if (isNight) kit.box({ x, z, w: 23.2, d: 23.2, h: 0.45, y: g + 59.1, rot, color: '#ffd990', mat: 'emis', reserve: false });

      // Tapered Open-Lattice Upper Iron Shaft (y = 62..138)
      const tiers = kit.q(5, 7, 9);
      const halfAt = (f) => 2.7 + 5.6 * Math.pow(1 - f, 1.55);
      const yShaft0 = 62.2, yShaft1 = 138.0;
      const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
      for (let t = 0; t < tiers; t++) {
        const f0 = t / tiers, f1 = (t + 1) / tiers;
        const y0 = yShaft0 + (yShaft1 - yShaft0) * f0;
        const y1 = yShaft0 + (yShaft1 - yShaft0) * f1;
        const r0 = halfAt(f0), r1 = halfAt(f1);
        const cTh = 1.65 - f0 * 0.75;
        for (let ci = 0; ci < 4; ci++) {
          const [ax, az] = corners[ci];
          const [bx, bz] = corners[(ci + 1) % 4];
          const p0 = pt(ax * r0, y0, az * r0), p1 = pt(ax * r1, y1, az * r1);
          const q0 = pt(bx * r0, y0, bz * r0), q1 = pt(bx * r1, y1, bz * r1);
          kit.beam({ from: p0, to: p1, thick: cTh, color: C, mat: mMetal, lit: L });
          kit.beam({ from: p1, to: q1, thick: cTh * 0.55, color: CG, mat: mMetal, lit: L });
          if (!low) {
            kit.beam({ from: p0, to: q1, thick: cTh * 0.38, color: CD, mat: mMetal, lit: L });
            if (ctx.quality === 'high') {
              kit.beam({ from: q0, to: p1, thick: cTh * 0.38, color: CD, mat: mMetal, lit: L });
            }
          }
        }
      }
      kit.box({ x, z, y: g + 62.2, w: 3.4, d: 3.4, h: 75.5, rot, color: '#4c3a24', lit: 0.5, reserve: false });

      // 3rd Belvedere Observatory Deck (y = 138..146), glazed lantern gallery, iron cupola & 19 m broadcast needle
      kit.box({ x, z, y: g + 138.0, w: 8.6, d: 8.6, h: 1.4, rot, color: CG, mat: mMetal, lit: L, reserve: false });
      kit.box({ x, z, y: g + 139.4, w: 7.0, d: 7.0, h: 4.0, rot, color: '#446884', mat: mGlass, lit: 0.85, reserve: false });
      kit.box({ x, z, y: g + 143.4, w: 8.8, d: 8.8, h: 1.0, rot, color: CG, mat: mMetal, lit: L, reserve: false });
      kit.dome({ x, z, y: g + 144.4, r: 3.6, h: 4.4, sides: kit.q(8, 12, 16), rings: 5, color: C, mat: mMetal, lit: L });
      kit.cylinder({ x, z, y: g + 148.6, r: 0.72, rTop: 0.14, h: 16.4, sides: 8, color: '#dcd2be', mat: mMetal, lit: 0.9, reserve: false });
      if (isNight) {
        kit.box({ x, z, y: g + 140.4, w: 7.4, d: 7.4, h: 0.5, rot, color: '#ffe4a4', mat: 'emis', reserve: false });
        for (const y of [31.5, 61, 141]) kit.glow({ at: [x, g + y, z], color: '#ffd890', size: GS(60) });
        kit.glow({ at: [x, g + 166, z], color: '#ffffff', size: GS(28) });
      }
      kit.reserve({ x, z, r: 40 });
    }

    // ---- Paris Hot-Air Balloon Marquee: fluted gold pylon, gondola & multi-band Montgolfier balloon
    {
      const x = -529, z = 594, g = ctx.groundY(x, z);
      if (ctx.clearOfTrack(x, z, 12, 3)) {
        kit.cylinder({ x, z, y: g, r: 3.8, rTop: 3.2, h: 2.8, sides: 12, color: '#cfc4ae', lit: 0.55, reserve: false });
        kit.cylinder({ x, z, y: g + 2.8, r: 2.3, rTop: 1.6, h: 22.5, sides: 12, color: '#c9b27a', mat: mMetal, lit: 0.7, reserve: false });
        kit.cylinder({ x, z, y: g + 25.3, r: 3.1, rTop: 3.6, h: 2.6, sides: 10, color: '#b4863c', mat: mMetal, lit: 0.75, reserve: false });
        kit.dome({ x, z, y: g + 37.5, r: 10.6, h: 11.4, cut: 2, sides: kit.q(14, 20, 26), rings: kit.q(8, 12, 14), color: isNight ? '#3b6cff' : '#2f55c8', mat: isNight ? 'emis' : 'solid' });
        kit.cylinder({ x, z, y: g + 35.8, r: 10.85, rTop: 10.85, h: 2.4, sides: kit.q(14, 20, 26), color: isNight ? '#ff4448' : '#c82b2e', mat: isNight ? 'emis' : 'solid', cap: false, reserve: false });
        kit.cylinder({ x, z, y: g + 38.2, r: 10.75, rTop: 10.6, h: 0.9, sides: kit.q(14, 20, 26), color: '#f2cf6b', mat: isNight ? 'emis' : mMetal, cap: false, reserve: false });
        kit.cylinder({ x, z, y: g + 34.9, r: 10.6, rTop: 10.75, h: 0.9, sides: kit.q(14, 20, 26), color: '#f2cf6b', mat: isNight ? 'emis' : mMetal, cap: false, reserve: false });
      }
    }

    // ---- Campanile of The Venetian: 96 m brick bell tower with pilasters, open 3-bay marble belfry & copper spire
    {
      const x = -421, z = -529, rot = 0.15;
      if (ctx.clearOfTrack(x, z, 10, 3)) {
        const g = ctx.groundY(x, z);
        const { pt } = localFrame(x, g, z, rot);
        kit.box({ x, z, y: g, w: 14.8, d: 14.8, h: 5.5, rot, color: '#e6dfd0', lit: 0.7, reserve: false });
        kit.box({ x, z, y: g + 5.5, w: 14.0, d: 14.0, h: 1.2, rot, color: '#d4cab6', lit: 0.7, reserve: false });
        const shaft = kit.box({ x, z, y: g + 6.7, w: 13.0, d: 13.0, h: 63.3, rot, color: '#b66844', lit: 0.8 });
        if (!low) {
          for (const side of [
            { lx: 0, lz: 6.62, w: 1.0, d: 0.45 }, { lx: -3.8, lz: 6.62, w: 1.0, d: 0.45 }, { lx: 3.8, lz: 6.62, w: 1.0, d: 0.45 },
            { lx: 0, lz: -6.62, w: 1.0, d: 0.45 }, { lx: -3.8, lz: -6.62, w: 1.0, d: 0.45 }, { lx: 3.8, lz: -6.62, w: 1.0, d: 0.45 },
            { lx: 6.62, lz: 0, w: 0.45, d: 1.0 }, { lx: 6.62, lz: -3.8, w: 0.45, d: 1.0 }, { lx: 6.62, lz: 3.8, w: 0.45, d: 1.0 },
            { lx: -6.62, lz: 0, w: 0.45, d: 1.0 }, { lx: -6.62, lz: -3.8, w: 0.45, d: 1.0 }, { lx: -6.62, lz: 3.8, w: 0.45, d: 1.0 },
          ]) {
            const [px, , pz] = pt(side.lx, 0, side.lz);
            kit.box({ x: px, y: g + 6.7, z: pz, w: side.w, d: side.d, h: 63.3, rot, color: '#9c5234', lit: 0.75, reserve: false });
          }
          for (const sy of [24, 46, 68.8]) {
            kit.box({ x, z, y: g + sy, w: 14.0, d: 14.0, h: 1.0, rot, color: '#ebe4d2', lit: 0.85, reserve: false });
          }
        }
        const bY = shaft.top;
        kit.box({ x, z, y: bY, w: 14.6, d: 14.6, h: 1.2, rot, color: '#f0e8d6', lit: 0.9, reserve: false });
        kit.box({ x, z, y: bY + 1.2, w: 8.6, d: 8.6, h: 9.2, rot, color: isNight ? '#58442c' : '#2a2622', lit: 0.5, reserve: false });
        if (isNight) {
          kit.box({ x, z, y: bY + 2.0, w: 9.0, d: 9.0, h: 7.4, rot, color: '#ffd998', mat: 'emis', reserve: false });
        }
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const [cx, , cz] = pt(sx * 5.65, 0, sz * 5.65);
            kit.box({ x: cx, y: bY + 1.2, z: cz, w: 2.3, d: 2.3, h: 9.4, rot, color: '#f2ead8', lit: 0.92, reserve: false });
          }
        }
        if (!low) {
          for (const off of [-2.0, 2.0]) {
            for (const s of [-1, 1]) {
              const [ax, , az] = pt(off, 0, s * 6.0);
              kit.cylinder({ x: ax, y: bY + 1.2, z: az, r: 0.42, h: 9.2, sides: 8, color: '#f4eee0', lit: 0.95, reserve: false });
              const [bx, , bz] = pt(s * 6.0, 0, off);
              kit.cylinder({ x: bx, y: bY + 1.2, z: bz, r: 0.42, h: 9.2, sides: 8, color: '#f4eee0', lit: 0.95, reserve: false });
            }
          }
        }
        kit.box({ x, z, y: bY + 10.6, w: 15.0, d: 15.0, h: 1.2, rot, color: '#f2ead8', lit: 0.9, reserve: false });
        kit.box({ x, z, y: bY + 11.8, w: 13.6, d: 13.6, h: 2.6, rot, color: '#e6dec8', lit: 0.85, reserve: false });
        kit.box({ x, z, y: bY + 14.4, w: 14.8, d: 14.8, h: 0.75, rot, color: '#f4eee0', lit: 0.92, reserve: false });
        kit.roof({ x, y: bY + 15.1, z, w: 13.2, d: 13.2, rot, kind: 'hip', rise: 14.5, color: '#588c70', lit: 0.85 });
        kit.cylinder({ x, z, y: bY + 29.4, r: 0.45, rTop: 0.14, h: 3.4, sides: 8, color: '#f0ca62', mat: mMetal, lit: 0.95, reserve: false });
        if (isNight) kit.glow({ at: [x, bY + 6, z], color: '#ffe2b0', size: GS(34) });
      }
    }

    // ---- Fountains of Bellagio: the lake in front of the hotel, promenade coping, and sweeping multi-jet choreography
    {
      if (ctx.quality === 'low') kit.extrude({ points: LAKE, h: 0.35, color: '#0d2238', topColor: '#12304e', reserve: false }); else kit.water({ points: LAKE, color: isNight ? 0x0a1a2c : 0x2a7fa6 });
      kit.reserve({ points: LAKE, pad: 4 });
      const gy = ctx.groundY(-640, 440);
      if (!low) {
        for (let z = 320; z <= 575; z += 18) {
          if (ctx.clearOfTrack(-596, z, 2.5, 2.5)) {
            kit.box({ x: -596, y: gy, z, w: 1.1, d: 1.1, h: 1.7, color: '#ebe4d4', lit: 0.75, reserve: false });
            if (isNight && z % 36 === 0) kit.box({ x: -596, y: gy + 1.7, z, w: 0.55, d: 0.55, h: 0.65, color: '#ffe0a4', mat: 'emis', reserve: false });
          }
        }
      }
      const n = kit.q(10, 18, 28);
      for (let i = 0; i < n; i++) {
        const a = -0.9 + 1.8 * i / (n - 1), fx = -700 + Math.cos(a) * 62, fz = 440 + Math.sin(a) * 120;
        const h = 20 + 24 * Math.abs(Math.sin(i * 1.45));
        kit.cylinder({ x: fx, z: fz, y: gy, r: 1.05, rTop: 0.22, h, sides: 6, color: '#eef6ff', mat: isNight ? 'emis' : 'solid', cap: false, reserve: false });
        if (!low && i % 2 === 0) {
          const sh = h * 0.68;
          for (const sd of [-1, 1]) {
            kit.beam({
              from: [fx, gy + 0.4, fz],
              to: [fx + sd * 3.8, gy + sh, fz + sd * 4.6],
              thick: 0.62, color: '#dceeff', mat: isNight ? 'emis' : 'solid', lit: 0.9,
            });
          }
        }
        if (isNight && i % 2 === 0) kit.glow({ at: [fx, gy + h * 0.62, fz], color: '#dfeeff', size: GS(28) });
      }
    }

    // ---- palms along the boulevard (turn 12 to turn 14)
    const s0 = (ctx.corner(12) || { s: 3221 }).s + 60, s1 = (ctx.corner(14) || { s: 5165 }).s - 40;
    for (let s = s0; s < s1; s += kit.q(70, 44, 30)) for (const sd of ['L', 'R']) { const p = ctx.behindWall(s, sd, 5 + ctx.rng() * 3); kit.tree(p.x, p.z, 'palm', 1.15); }
  },
};
