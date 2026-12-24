/**
 * What a shared link's preview and a search result say about meteocool, in
 * every language the app speaks (src/locale/choose.ts). A share link names
 * the sender's language in `share_lang` (src/lib/shareLink.ts); English
 * otherwise. The motto stays English in all of them but French.
 *
 * Not typed by the app's locale list: choose.ts reads the page, which the
 * Worker's types have no window for. The tests hold the two to the same
 * languages.
 *
 * Kept free of Worker globals, so the tests can run it under Node.
 */

export interface PreviewCopy {
  /** OpenGraph's locale, language and territory. */
  locale: string;
  title: string;
  description: string;
}

export const PREVIEW_COPY: Record<string, PreviewCopy> = {
  en: {
    locale: "en_US",
    title: "meteocool – Live Rain Radar, Lightning & Storm Tracking",
    description:
      "Free 3D rain radar for Europe and the US with lightning and storm cell tracking, plus super-accurate push notifications, column maximum, VIL, Echo Tops and much more. Open source since 2018, for iOS, Android and the web. Chase it or avoid it.",
  },
  de: {
    locale: "de_DE",
    title: "meteocool – Live-Regenradar, Blitze & Gewittertracking",
    description:
      "Kostenloses 3D-Regenradar für Europa und die USA mit Blitzen und Gewitterzellen-Tracking in Echtzeit, dazu supergenaue Push-Benachrichtigungen, Säulenmaximum, VIL, Echotops und vieles mehr. Seit 2018 Open Source, für iOS, Android und das Web. Chase it or avoid it.",
  },
  fr: {
    locale: "fr_FR",
    title: "meteocool – radar de pluie en direct, foudre et suivi des orages",
    description:
      "Radar de pluie 3D gratuit pour l'Europe et les États-Unis : foudre et suivi des cellules orageuses en temps réel, avec des notifications push ultra-précises, le maximum de colonne, le VIL, les sommets d'écho et bien plus. Open source depuis 2018, pour iOS, Android et le web. Chassez l'orage ou évitez-le.",
  },
  it: {
    locale: "it_IT",
    title: "meteocool – Radar pioggia in diretta, fulmini e temporali",
    description:
      "Radar pioggia 3D gratuito per l’Europa e gli Stati Uniti: fulmini e tracciamento delle celle temporalesche in diretta, notifiche push precisissime, massimo della colonna, VIL, echo top e molto altro. Open source dal 2018, per iOS, Android e il web. Chase it or avoid it.",
  },
  es: {
    locale: "es_ES",
    title: "meteocool – Radar de lluvia en directo, rayos y seguimiento de tormentas",
    description:
      "Radar de lluvia 3D gratuito para Europa y Estados Unidos, con rayos y seguimiento de células tormentosas, además de notificaciones push muy precisas, máximo de la columna, VIL, topes de eco y mucho más. Código abierto desde 2018, para iOS, Android y la web. Chase it or avoid it.",
  },
  pl: {
    locale: "pl_PL",
    title: "meteocool – radar opadów na żywo, wyładowania i śledzenie burz",
    description:
      "Darmowy radar opadów 3D dla Europy i USA: wyładowania i śledzenie komórek burzowych na żywo, a do tego bardzo dokładne powiadomienia push, maksimum kolumny, VIL, wierzchołki echa i wiele więcej. Open source od 2018 roku, na iOS, Androida i w przeglądarce. Chase it or avoid it.",
  },
  nl: {
    locale: "nl_NL",
    title: "meteocool – live buienradar, bliksem en onweerstracking",
    description:
      "Gratis 3D-buienradar voor Europa en de VS met bliksem en het volgen van onweerscellen, plus supernauwkeurige pushmeldingen, kolommaximum, VIL, echotoppen en nog veel meer. Open source sinds 2018, voor iOS, Android en het web. Chase it or avoid it.",
  },
  cs: {
    locale: "cs_CZ",
    title: "meteocool – srážkový radar živě, blesky a sledování bouřek",
    description:
      "Bezplatný 3D srážkový radar pro Evropu a USA: blesky a sledování bouřkových buněk v reálném čase, k tomu velmi přesná push oznámení, maximum sloupce, VIL, echotopy a mnohem více. Open source od roku 2018, pro iOS, Android a web. Chase it or avoid it.",
  },
  sk: {
    locale: "sk_SK",
    title: "meteocool – zrážkový radar, blesky a búrky naživo",
    description:
      "Bezplatný 3D zrážkový radar pre Európu a USA: blesky a sledovanie búrkových buniek v reálnom čase, k tomu veľmi presné push notifikácie, maximum stĺpca, VIL, echotopy a oveľa viac. Open source od roku 2018, pre iOS, Android a web. Chase it or avoid it.",
  },
  hu: {
    locale: "hu_HU",
    title: "meteocool – Élő csapadékradar, villámok és zivatarkövetés",
    description:
      "Ingyenes 3D-s csapadékradar Európához és az USA-hoz villámokkal és zivatarcellák követésével, rendkívül pontos push-értesítésekkel, oszlopmaximummal, VIL-lel, echótetőkkel és még sok mással. 2018 óta nyílt forráskódú, iOS-re, Androidra és webre. Chase it or avoid it.",
  },
  ro: {
    locale: "ro_RO",
    title: "meteocool – radar de ploaie în timp real, fulgere și urmărirea furtunilor",
    description:
      "Radar de ploaie 3D gratuit pentru Europa și SUA, cu fulgere și urmărirea celulelor de furtună, plus notificări push foarte precise, maxim pe coloană, VIL, vârfurile ecourilor și multe altele. Open source din 2018, pentru iOS, Android și web. Chase it or avoid it.",
  },
  lt: {
    locale: "lt_LT",
    title: "meteocool – lietaus radaras, žaibai ir audrų sekimas realiu laiku",
    description:
      "Nemokamas 3D lietaus radaras Europai ir JAV: žaibai ir audrų celių sekimas realiu laiku, taip pat itin tikslūs push pranešimai, stulpelio maksimumas, VIL, aido viršūnės ir dar daugiau. Atvirasis kodas nuo 2018 m., skirta iOS, Android ir žiniatinkliui. Chase it or avoid it.",
  },
  et: {
    locale: "et_EE",
    title: "meteocool – vihmaradar, välk ja äikese jälgimine reaalajas",
    description:
      "Tasuta 3D-vihmaradar Euroopale ja USA-le: välk ja äikeserakkude jälgimine reaalajas, lisaks ülitäpsed tõuketeavitused, sambamaksimum, VIL, kaja ülapiirid ja palju muud. Avatud lähtekoodiga alates 2018. aastast, iOS-ile, Androidile ja veebi. Chase it or avoid it.",
  },
  hr: {
    locale: "hr_HR",
    title: "meteocool – radar kiše, munje i praćenje oluja uživo",
    description:
      "Besplatni 3D radar kiše za Europu i SAD: munje i praćenje olujnih ćelija u stvarnom vremenu, uz to vrlo precizne push obavijesti, maksimum stupca, VIL, vrhovi odjeka i još mnogo toga. Otvoreni kod od 2018., za iOS, Android i web. Chase it or avoid it.",
  },
  da: {
    locale: "da_DK",
    title: "meteocool – live regnradar, lyn og uvejrssporing",
    description:
      "Gratis 3D-regnradar for Europa og USA med lyn og sporing af uvejrsceller, plus superpræcise pushnotifikationer, søjlemaksimum, VIL, ekkotoppe og meget mere. Open source siden 2018, til iOS, Android og nettet. Chase it or avoid it.",
  },
  fi: {
    locale: "fi_FI",
    title: "meteocool – sadetutka, salamat ja ukkoset reaaliajassa",
    description:
      "Ilmainen 3D-sadetutka Euroopalle ja Yhdysvalloille: salamat ja ukkossolujen seuranta reaaliajassa, lisäksi erittäin tarkat push-ilmoitukset, pylväsmaksimi, VIL, kaikukorkeudet ja paljon muuta. Avointa lähdekoodia vuodesta 2018, iOS:lle, Androidille ja verkkoon. Chase it or avoid it.",
  },
  sv: {
    locale: "sv_SE",
    title: "meteocool – regnradar live, blixtar och spårning av åskväder",
    description:
      "Gratis 3D-regnradar för Europa och USA med blixtar och spårning av åskceller i realtid, plus supernoggranna pushnotiser, kolumnmax, VIL, ekotoppar och mycket mer. Öppen källkod sedan 2018, för iOS, Android och webben. Chase it or avoid it.",
  },
  nb: {
    locale: "nb_NO",
    title: "meteocool – nedbørradar, lyn og tordenværssporing i sanntid",
    description:
      "Gratis 3D-nedbørradar for Europa og USA med lyn og sporing av tordenceller i sanntid, pluss svært presise push-varsler, kolonnemaks, VIL, ekkotopper og mye mer. Åpen kildekode siden 2018, for iOS, Android og nettet. Chase it or avoid it.",
  },
  is: {
    locale: "is_IS",
    title: "meteocool – Veðursjá í rauntíma, eldingar og þrumuveður",
    description:
      "Ókeypis þrívíddarveðursjá fyrir Evrópu og Bandaríkin sem fylgist með eldingum og þrumufrumum, auk hárnákvæmra tilkynninga, súluhámarks, VIL, endurvarpstoppa og margs fleira. Opinn hugbúnaður frá 2018 fyrir iOS, Android og vefinn. Chase it or avoid it.",
  },
};

/** Older systems' names for Norwegian, which is written in Bokmål here (as in choose.ts). */
const ALIASES: Record<string, string> = { no: "nb", nn: "nb" };

/** The copy for a `share_lang`, English for none or one the app does not speak. */
export function previewCopy(lang: string | null): PreviewCopy {
  const subtag = (lang ?? "").trim().toLowerCase().split(/[-_]/)[0];
  const language = Object.hasOwn(ALIASES, subtag) ? ALIASES[subtag] : subtag;
  // Own keys only: `share_lang=constructor` is a URL anyone can send.
  return Object.hasOwn(PREVIEW_COPY, language) ? PREVIEW_COPY[language] : PREVIEW_COPY.en;
}

/** The other languages' OpenGraph locales, its alternates. */
export function alternateLocales(copy: PreviewCopy): string[] {
  return Object.values(PREVIEW_COPY).map((other) => other.locale).filter((locale) => locale !== copy.locale);
}
