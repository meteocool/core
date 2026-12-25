import assert from "node:assert/strict";
import test from "node:test";
import { fromLonLat } from "ol/proj";
import { drawnByAny, insideRings, networkAt } from "../../src/layers/networkAt.ts";
import { NOWCAST_DOMAINS } from "../../src/lib/nowcast.ts";

/** A table of places: name, lat, lon, the network drawing there (undefined: DWD's, or none), and why. */
type Place = [string, number, number, string | undefined, string?];

/** Which network draws at each place of a table, by name, to compare whole. */
const drawnAt = (places: Place[]) => Object.fromEntries(places.map(([place, lat, lon]) => [place, networkAt(lat, lon)]));
const expected = (places: Place[]) => Object.fromEntries(places.map(([place, , , network]) => [place, network]));

/*
 * The places the backend's own tests pin on the same coverage document.
 * "de" there is undefined here: DWD's ground
 * has no layer of its own to name. Distances are to each network's nearest
 * radar, in km.
 */

/** Inside a network's own borders that network draws, though another's radar may be nearer. */
const INSIDE: Place[] = [
  ["Munich", 48.14, 11.58, undefined],
  ["Bern", 46.95, 7.45, "ch"],
  ["Paris", 48.86, 2.35, "fr"],
  ["Bordeaux", 44.84, -0.58, "fr", "off DWD's grid"],
  ["Lille", 50.63, 3.06, "fr", "Jabbeke 62, Avesnes 77"],
  ["Prague", 50.08, 14.43, "cz"],
  ["Warsaw", 52.23, 21.01, "pl"],
  ["Brussels", 50.85, 4.35, "be"],
  ["Antwerp", 51.22, 4.40, "be", "Helchteren 72, Herwijnen 86"],
  ["Aachen", 50.78, 6.08, undefined, "Helchteren 57, Essen 93; Germany"],
  ["Bratislava", 48.15, 17.11, "sk"],
  ["Košice", 48.72, 21.26, "sk"],
  ["Vilnius", 54.69, 25.28, "lt", "Vilnius 13"],
  ["Kaunas", 54.90, 23.89, "lt", "Vilnius 84"],
  ["Klaipėda", 55.70, 21.14, "lt", "Laukuva 70"],
  ["Šiauliai", 55.93, 23.32, "lt", "Laukuva 77"],
  ["Białystok", 53.13, 23.16, "pl", "Uzranki 141; Vilnius reaches it"],
  ["Suwałki", 54.10, 22.93, "pl", "Uzranki 103; Vilnius reaches it"],
  ["Tallinn", 59.44, 24.75, "ee", "Harku 10, Vihti 125"],
  ["Tartu", 58.38, 26.72, "ee", "Sürgavere 71"],
  ["Pärnu", 58.39, 24.50, "ee", "Sürgavere 60"],
  ["Dublin", 53.35, -6.26, "ie"],
  ["Cork", 51.90, -8.47, "ie"],
  ["Galway", 53.27, -9.05, "ie"],
  ["Limerick", 52.66, -8.63, "ie"],
  ["Waterford", 52.26, -7.11, "ie", "Shannon 132, Dublin 143"],
  ["Zagreb", 45.81, 15.98, "hr", "Bilogora 95"],
  ["Split", 43.51, 16.44, "hr", "Debeljak 104"],
  ["Rijeka", 45.33, 14.44, "hr", "Goli 43"],
  ["Varaždin", 46.31, 16.34, "hr", "Pogányvár 68 is nearer, Bilogora 82"],
  ["Copenhagen", 55.68, 12.57, "dk", "Stevns 40, Ängelholm 79"],
  ["Aarhus", 56.16, 10.21, "dk", "Samsø 45"],
  ["Odense", 55.40, 10.40, "dk", "Samsø 47"],
  ["Aalborg", 57.05, 9.92, "dk", "Sindal 51"],
  ["Esbjerg", 55.48, 8.46, "dk", "Rømø 34"],
  ["Holstebro", 56.36, 8.62, "dk", "Rømø 132"],
  ["Thyborøn", 56.70, 8.21, "dk", "Sindal 146"],
  ["Rønne", 55.10, 14.71, "dk", "Bornholm 12"],
  ["Nykøbing Falster", 54.77, 11.87, "dk", "Stevns 72; DWD's Rostock 67 is nearer"],
  ["Flensburg", 54.78, 9.44, undefined, "Rømø 72 is nearer; Germany"],
  ["Amsterdam", 52.37, 4.90, "nl", "Herwijnen 62, Helchteren 149"],
  ["Rotterdam", 51.92, 4.48, "nl", "Herwijnen 46, Helchteren 114"],
  ["The Hague", 52.08, 4.30, "nl", "Herwijnen 64, Jabbeke 131"],
  ["Utrecht", 52.09, 5.12, "nl", "Herwijnen 28"],
  ["Eindhoven", 51.44, 5.47, "nl", "Helchteren 41 is nearer, Herwijnen 50"],
  ["Maastricht", 50.85, 5.69, "nl", "Helchteren 32 is nearer, Herwijnen 116"],
  ["Groningen", 53.22, 6.57, "nl", "DWD's Borkum 40 is nearer, Den Helder 123"],
  ["Enschede", 52.22, 6.89, "nl", "DWD's Essen 91 is nearer, Herwijnen 128"],
  ["Arnhem", 51.98, 5.91, "nl", "Herwijnen 55, Essen 97"],
  ["Nijmegen", 51.84, 5.86, "nl"],
  ["Zwolle", 52.52, 6.08, "nl"],
  ["Leeuwarden", 53.20, 5.80, "nl"],
  ["Helsinki", 60.17, 24.94, "fi", "Vihti 50, Harku 88"],
  ["Espoo", 60.21, 24.66, "fi"],
  ["Tampere", 61.50, 23.76, "fi"],
  ["Turku", 60.45, 22.27, "fi"],
  ["Oulu", 65.01, 25.47, "fi"],
  ["Jyväskylä", 62.24, 25.75, "fi"],
  ["Rovaniemi", 66.50, 25.73, "fi"],
  ["Mariehamn", 60.10, 19.94, "fi", "on Åland"],
  ["Vaasa", 63.10, 21.62, "fi", "Vimpeli 111, Örnsköldsvik 172"],
  ["Ivalo", 68.66, 27.55, "fi", "Kaunispää 26, norsg 176"],
  ["Utsjoki", 69.91, 27.03, "fi", "Berlevåg 101 is nearer, Kaunispää 165"],
  ["Stockholm", 59.33, 18.07, "se", "Bålsta 42"],
  ["Uppsala", 59.86, 17.64, "se", "Bålsta 28"],
  ["Umeå", 63.83, 20.26, "se", "Örnsköldsvik 94"],
  ["Luleå", 65.58, 22.15, "se", "Luleå 21"],
  ["Kiruna", 67.86, 20.23, "se", "Kiruna 24"],
  ["Visby", 57.64, 18.30, "se", "Hemse 38"],
  ["Östersund", 63.18, 14.64, "se", "Östersund 14"],
  ["Malmö", 55.60, 13.00, "se", "Stevns 46 is nearer, Ängelholm 86"],
  ["Helsingborg", 56.05, 12.69, "se", "Ängelholm 37, Stevns 82"],
  ["Gothenburg", 57.71, 11.97, "se", "Vara 79"],
  ["Oslo", 59.91, 10.75, "no", "Hurum 33"],
  ["Bergen", 60.39, 5.32, "no", "Bømlo 61"],
  ["Trondheim", 63.43, 10.40, "no", "Rissa 31"],
  ["Stavanger", 58.97, 5.73, "no"],
  ["Tromsø", 69.65, 18.96, "no"],
  ["Bodø", 67.28, 14.40, "no"],
  ["Kristiansand", 58.15, 7.99, "no"],
  ["Narvik", 68.44, 17.43, "no", "Andøya 106, Kiruna 156"],
  ["Kirkenes", 69.73, 30.05, "no", "Berlevåg 95"],
  ["Alta", 69.97, 23.27, "no", "Hasvik 77"],
  ["Szombathely", 47.23, 16.62, "hu", "Pogányvár 72"],
  ["Debrecen", 47.53, 21.63, "hu", "Napkor 52"],
  ["Szeged", 46.25, 20.15, "hu", "Szentes 48"],
  ["Pécs", 46.07, 18.23, "hu", "Hármashegy 15"],
  ["Siófok", 46.90, 18.05, "hu", "Pogányvár 80, Hármashegy 83"],
  ["Reykjavik", 64.15, -21.94, "is", "Keflavík 37"],
  ["Akureyri", 65.68, -18.09, "is", "Skagi 107"],
  ["Ísafjörður", 66.07, -23.13, "is", "Skagi 129"],
  ["Egilsstaðir", 65.27, -14.40, "is", "Bjólfur 16"],
  ["Höfn", 64.25, -15.21, "is", "Bjólfur 125"],
  ["Vík", 63.42, -19.01, "is", "Keflavík 191"],
  ["Grímsey", 66.54, -18.02, "is", "Skagi 114"],
  ["Valletta", 35.90, 14.51, "mt", "Gudja 6"],
  ["Victoria on Gozo", 36.04, 14.24, "mt", "Gudja 30"],
  ["Linz", 48.31, 14.29, "at", "Hochficht 55"],
  ["Wels", 48.16, 14.02, "at", "Hochficht 65, Isen 143"],
  ["Steyr", 48.04, 14.42, "at", "Hochficht 86"],
  ["Liezen", 47.57, 14.24, "at", "Hochficht 132"],
  ["Bucharest", 44.43, 26.10, "ro", "Bucharest 9"],
  ["Constanța", 44.18, 28.63, "ro", "Medgidia 31"],
  ["Iași", 47.16, 27.59, "ro", "Bârnova 16"],
  ["Timișoara", 45.75, 21.23, "ro", "Timișoara 3"],
  ["Oradea", 47.05, 21.93, "ro", "Oradea 5"],
  ["Cluj-Napoca", 46.77, 23.59, "ro", "Bobohalma 67"],
  ["Sibiu", 45.80, 24.15, "ro", "Bobohalma 63"],
  ["Satu Mare", 47.79, 22.88, "ro", "Napkor 77 is nearer, Oradea 105"],
  ["Madrid", 40.42, -3.70, "es", "Torrejón de Velasco 27"],
  ["Seville", 37.39, -5.98, "es", "El Castillo de las Guardas 46"],
  ["Málaga", 36.72, -4.42, "es", "Alhaurín el Grande 24"],
  ["Palma", 39.57, 2.65, "es", "Llucmajor 24"],
  ["Barcelona", 41.39, 2.17, "es", "Gelida 24"],
  ["Bilbao", 43.26, -2.93, "es", "Maruri-Jatabe 17"],
  ["Zaragoza", 41.65, -0.89, "es", "Perdiguera 30"],
  ["Valencia", 39.47, -0.38, "es", "Fortuna 151"],
  ["A Coruña", 43.36, -8.41, "es", "Cerceda 23"],
  ["Perpignan", 42.70, 2.90, "fr", "Opoul 24"],
];

test("inside its own borders a network draws, though another's radar is nearer", () => {
  assert.deepEqual(drawnAt(INSIDE), expected(INSIDE));
});

/**
 * Two countries share their ground: in Hungary the nearest radar draws,
 * whoever's it is, and what is nearest to Budapest's or Maruri-Jatabe's is
 * a neighbour's where one of its radars is near enough.
 */
const SHARED: Place[] = [
  ["Budapest", 47.50, 19.04, "sk", "Budapest 13, Španí laz 84"],
  ["Komárom", 47.74, 18.12, "sk", "Budapest 87, Malý Javorník 92"],
  ["Tatabánya", 47.57, 18.40, "sk", "Budapest 61, Španí laz 98"],
  ["Székesfehérvár", 47.19, 18.41, "sk", "Budapest 64, Španí laz 133"],
  ["Győr", 47.69, 17.63, "sk", "Malý Javorník 72, Budapest 120"],
  ["Sopron", 47.68, 16.58, "sk", "Malý Javorník 77, Pogányvár 119"],
  ["Miskolc", 48.10, 20.78, "sk", "Kojšovská hoľa 77, Napkor 84"],
  ["Salgótarján", 48.10, 19.80, "sk", "Španí laz 43, Budapest 88"],
  ["Barcs", 45.96, 17.46, "hr", "Bilogora is nearer than Hármashegy"],
  ["Berettyóújfalu", 47.22, 21.53, "ro", "Oradea 34, Napkor 87"],
  ["Szolnok", 47.17, 20.18, "hu", "Szentes 63, Budapest 80"],
  ["Kecskemét", 46.91, 19.69, "hu", "Szentes 64, Budapest 70"],
  ["San Sebastián", 43.32, -1.98, "fr", "Maruri-Jatabe 70, Momuy 116"],
  ["Pamplona", 42.81, -1.64, "fr", "Maruri-Jatabe 118, Momuy 123"],
  ["the Bay of Biscay", 43.80, -2.00, "fr"],
  ["Vitoria", 42.85, -2.67, "es", "Maruri-Jatabe 63, Momuy 188"],
  ["Logroño", 42.47, -2.45, "es", "Maruri-Jatabe 108, Momuy 211"],
];

test("in Hungary and by the Bay of Biscay, neighbours draw some of a country's own ground", () => {
  assert.deepEqual(drawnAt(SHARED), expected(SHARED));
});

/** Outside every border the nearest radar that reaches draws, whatever its network, DWD's within its 150 km outline. */
const BEYOND: Place[] = [
  ["Luxembourg", 49.61, 6.13, "be", "Wideumont 56, Neuheilenbach 63"],
  ["Norwich", 52.63, 1.30, "be", "Jabbeke 201, Den Helder 238"],
  ["Innsbruck", 47.27, 11.40, undefined, "Isen 113, Memmingen 123"],
  ["Vienna", 48.21, 16.37, "sk", "Malý Javorník 58, Skalky 147"],
  ["Wiener Neustadt", 47.81, 16.24, "sk", "Malý Javorník 84, Pogányvár 142"],
  ["Eisenstadt", 47.85, 16.52, "sk", "Malý Javorník 65, Pogányvár 138"],
  ["Uzhhorod", 48.62, 22.30, "hu", "Napkor 79, Kojšovská hoľa 98"],
  ["Salzburg", 47.80, 13.04, undefined, "Isen 82"],
  ["Kiel", 54.32, 10.12, undefined, "Boostedt 36, Rømø 139"],
  ["Ljubljana", 46.06, 14.51, "hr", "Goli 119, Pogányvár 207"],
  ["Maribor", 46.55, 15.65, "hu", "Pogányvár 109, Bilogora 140"],
  ["Murska Sobota", 46.66, 16.17, "hu", "Pogányvár 68, Bilogora 117"],
  ["Graz", 47.07, 15.44, "hu", "Pogányvár 131, Malý Javorník 184"],
  ["Klagenfurt", 46.62, 14.31, "hr", "Goli 178, Pogányvár 210"],
  ["Trieste", 45.65, 13.78, "hr", "Goli 75"],
  ["Sarajevo", 43.86, 18.41, "hr", "Uljenje 131"],
  ["Subotica", 46.10, 19.67, "hu", "Szentes 84, Hármashegy 103"],
  ["Novi Sad", 45.27, 19.83, "hr", "Gradište 89, Timișoara 124"],
  ["Belgrade", 44.79, 20.45, "ro", "Timișoara 126, Gradište 143"],
  ["Sofia", 42.70, 23.32, "ro", "Craiova 184"],
  ["Ruse", 43.85, 25.97, "ro", "Bucharest 74"],
  ["Varna", 43.21, 27.91, "ro", "Medgidia 118"],
  ["Chișinău", 47.01, 28.86, "ro", "Bârnova 97"],
  ["Chernivtsi", 48.29, 25.94, "ro", "Bârnova 188"],
  ["Jelgava", 56.65, 23.72, "lt", "Laukuva 148, Sürgavere 231"],
  ["Liepāja", 56.51, 21.01, "lt", "Laukuva 126"],
  ["Ventspils", 57.39, 21.56, "se", "Hemse 190, Laukuva 203"],
  ["Daugavpils", 55.87, 26.54, "lt", "Vilnius 166"],
  ["Valmiera", 57.54, 25.43, "ee", "Sürgavere 105"],
  ["Pskov", 57.82, 28.33, "ee", "Sürgavere 181"],
  ["Kaliningrad", 54.71, 20.51, "pl", "Uzranki 112, Laukuva 149"],
  ["Sovetsk", 55.08, 21.89, "lt", "Laukuva 63, Uzranki 140"],
  ["Grodno", 53.68, 23.83, "lt", "Vilnius 134, Uzranki 161"],
  ["Lida", 53.89, 25.30, "lt", "Vilnius 83"],
  ["Minsk", 53.90, 27.56, "lt", "Vilnius 179"],
  ["Vyborg", 60.71, 28.75, "fi", "Anjalankoski 92, Kesälahti 145"],
  ["St Petersburg", 59.94, 30.31, "fi", "Anjalankoski 206, Kesälahti 221"],
  ["Belfast", 54.60, -5.93, "ie", "Dublin 132"],
  ["Derry", 55.00, -7.32, "ie", "Dublin 188"],
  ["Holyhead", 53.31, -4.63, "ie", "Dublin 108"],
  ["Douglas", 54.15, -4.48, "ie", "Dublin 141"],
  ["Liverpool", 53.41, -2.98, "ie", "Dublin 217"],
  ["Andorra la Vella", 42.51, 1.52, "fr", "Opoul and Toulouse 119"],
  ["Porto", 41.15, -8.61, "es", "Guadramiro 179"],
  ["Coimbra", 40.21, -8.43, "es", "Guadramiro 187"],
  ["Faro", 37.02, -7.93, "es", "El Castillo de las Guardas 160"],
  ["Tangier", 35.77, -5.80, "es", "Alhaurín el Grande 139"],
  ["Gibraltar", 36.14, -5.35, "es", "Alhaurín el Grande 81"],
  ["Oran", 35.70, -0.63, "es", "Níjar 181"],
  ["the sea half way from Malta to Sicily", 36.30, 14.47, "mt", "Gudja 50"],
];

test("beyond every border the nearest radar that reaches draws, whatever its network", () => {
  assert.deepEqual(drawnAt(BEYOND), expected(BEYOND));
});

/**
 * On a seam two radars are nearly equally far, so their beams equally high,
 * and either answer would be right; pinned so that a move of the seam is
 * noticed. Narva (Anjalankoski 180, Sürgavere 183, on the border river) and
 * Tornio/Haparanda, one town across a border, are left out.
 */
const SEAMS: Place[] = [
  ["Riga", 56.95, 24.11, "lt", "Laukuva 189.0, Sürgavere 190.2"],
  ["Murmansk", 68.97, 33.08, "no", "Berlevåg 233, Kaunispää 236"],
];

test("on a seam between two networks' radars the nearer one draws", () => {
  assert.deepEqual(drawnAt(SEAMS), expected(SEAMS));
});

/** Where no network draws: past every radar. */
const NONE: Place[] = [
  ["Manchester", 53.48, -2.24, undefined, "Dublin 266"],
  ["Birmingham", 52.49, -1.89, undefined, "Dublin 311, Jabbeke 371"],
  ["Glasgow", 55.86, -4.25, undefined, "Dublin 300"],
  ["Cardiff", 51.48, -3.18, undefined, "Dublin 301, Plabennec 348"],
  ["Lisbon", 38.72, -9.14, undefined, "Sierra de Fuentes 259"],
  ["Algiers", 36.75, 3.06, undefined, "Llucmajor 293"],
  ["Las Palmas", 28.10, -15.40, undefined],
  ["Odesa", 46.48, 30.72, undefined, "Bârnova 246"],
  ["Skopje", 42.00, 21.43, undefined, "Craiova 324"],
  ["Tórshavn", 62.01, -6.77, undefined, "Bjólfur 510"],
  // Gudja's files run to 200 km and are read to 100, short of Sicily's coast.
  ["Pozzallo", 36.73, 14.85, undefined, "Gudja 103"],
  ["Ragusa", 36.93, 14.73, undefined, "Gudja 122"],
  ["Catania", 37.50, 15.09, undefined, "Gudja 191"],
  ["Lampedusa", 35.50, 12.61, undefined, "Gudja 173"],
  ["Palermo", 38.12, 13.36, undefined, "Gudja 271"],
  ["Tripoli", 32.89, 13.19, undefined, "Gudja 350"],
  ["Tunis", 36.81, 10.18, undefined, "Gudja 399"],
];

test("where no radar reaches, no network draws", () => {
  assert.deepEqual(drawnAt(NONE), expected(NONE));
});

test("a ring wound the other way is a hole, under the nonzero rule", () => {
  const outer = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const hole = [[4, 4], [4, 6], [6, 6], [6, 4]];
  assert.equal(insideRings([outer, hole], [2, 2]), true);
  assert.equal(insideRings([outer, hole], [5, 5]), false);
  assert.equal(insideRings([outer, hole], [12, 5]), false);
});

test("a point on a corner, a level edge or a ring's lowest and highest line is in or out as it always was", () => {
  // A step: level edges at 0, 4 and 10, and corners the point's own height passes through.
  const step = [[0, 0], [10, 0], [10, 4], [6, 4], [6, 10], [0, 10]];
  const inside = (x: number, y: number) => insideRings([step], [x, y]);
  // The lowest line and the left edge belong to a ring, the highest and the right one do not.
  assert.deepEqual([inside(5, 0), inside(0, 5), inside(5, 10), inside(6, 5), inside(10, 2)], [true, true, false, false, false]);
  assert.deepEqual([inside(0, 0), inside(3, 4), inside(8, 4), inside(6, 4), inside(8, 3.999)], [true, true, false, false, true]);
  assert.deepEqual([inside(-1, 4), inside(11, 0), inside(11, 4), inside(-1, 10)], [false, false, false, false]);
  for (const [x, y] of [[NaN, 5], [5, NaN], [Infinity, 5], [5, Infinity], [5, -Infinity]]) assert.equal(inside(x, y), false, `${x}, ${y}`);
  assert.equal(insideRings([], [5, 5]), false);
  assert.equal(insideRings([[]], [5, 5]), false);
});

test("a network's nowcast covers its own ground, and none of another's", () => {
  const paris = fromLonLat([2.35, 48.86]);
  const warsaw = fromLonLat([21.01, 52.23]);
  const munich = fromLonLat([11.58, 48.14]);
  assert.equal(drawnByAny(["fr"], paris), true);
  assert.equal(drawnByAny(["ch", "cz", "pl"], paris), false);
  assert.equal(drawnByAny(["fr", "pl"], warsaw), true);
  assert.equal(drawnByAny(["ch", "fr", "cz", "pl", "be", "sk", "lt", "ee", "hr", "dk", "nl", "fi", "se", "no"], munich), false);
  assert.equal(drawnByAny(["be"], fromLonLat([4.35, 50.85])), true); // Brussels
  assert.equal(drawnByAny(["sk"], fromLonLat([17.11, 48.15])), true); // Bratislava
  assert.equal(drawnByAny(["nl"], fromLonLat([4.90, 52.37])), true); // Amsterdam
  assert.equal(drawnByAny(["be"], fromLonLat([4.90, 52.37])), false);
  assert.equal(drawnByAny(["dk", "se"], fromLonLat([12.57, 55.68])), true); // Copenhagen
  assert.equal(drawnByAny([], paris), false);
});

test("Ireland's nowcast covers Ireland's ground", () => {
  for (const [, lat, lon] of [["Dublin", 53.35, -6.26], ["Cork", 51.90, -8.47], ["Belfast", 54.60, -5.93]] as const) {
    assert.equal(networkAt(lat, lon), "ie");
    assert.equal(drawnByAny(NOWCAST_DOMAINS, fromLonLat([lon, lat])), true);
  }
});

test("the nowcast covers the ground of Hungary, Malta, Austria, Romania and Spain", () => {
  for (const [, lat, lon, network] of [
    ["Budapest", 47.50, 19.04, "sk"], ["Szeged", 46.25, 20.15, "hu"],
    ["Valletta", 35.90, 14.51, "mt"], ["Gozo", 36.04, 14.24, "mt"], ["Linz", 48.31, 14.29, "at"],
    ["Bucharest", 44.43, 26.10, "ro"], ["Chișinău", 47.01, 28.86, "ro"],
    ["Madrid", 40.42, -3.70, "es"], ["Palma", 39.57, 2.65, "es"],
  ] as const) {
    assert.equal(networkAt(lat, lon), network);
    assert.equal(drawnByAny(NOWCAST_DOMAINS, fromLonLat([lon, lat])), true);
  }
});

test("Iceland has radar and no nowcast", () => {
  for (const [lat, lon] of [[64.15, -21.94], [65.68, -18.09]]) {
    assert.equal(networkAt(lat, lon), "is");
    assert.equal(drawnByAny(NOWCAST_DOMAINS, fromLonLat([lon, lat])), false);
  }
});

/** The United States: what MRMS's radars reach, Canada's too, on its grid, with no neighbour to share a seam with. */
const UNITED_STATES: Place[] = [
  ["New York", 40.71, -74.01, "us"],
  ["Dallas", 32.78, -96.80, "us"],
  ["Los Angeles", 34.05, -118.24, "us"],
  ["Chicago", 41.88, -87.63, "us"],
  ["Miami", 25.76, -80.19, "us"],
  ["Seattle", 47.61, -122.33, "us"],
  ["Toronto", 43.65, -79.38, "us"],
  ["Monterrey", 25.69, -100.32, "us", "Brownsville 290"],
  ["the Gulf", 24.63, -84.82, "us", "Key West 315"],
  ["Winnipeg", 49.90, -97.14, "us", "Canada's Woodlands radar"],
  ["Edmonton", 53.55, -113.49, "us", "Canada's Carvel radar"],
  ["Mexico City", 19.43, -99.13, undefined],
  ["the middle of the Gulf", 24.63, -87.50, undefined],
  ["Honolulu", 21.31, -157.86, undefined, "off MRMS's grid"],
  ["Anchorage", 61.22, -149.90, undefined, "off it too"],
  ["San Juan", 18.47, -66.11, undefined, "off it too"],
];

test("the United States draws where its radars reach on MRMS's grid, and nowhere past it", () => {
  assert.deepEqual(drawnAt(UNITED_STATES), expected(UNITED_STATES));
  assert.equal(drawnByAny(NOWCAST_DOMAINS, fromLonLat([-97.52, 35.47])), true); // Oklahoma City
});
