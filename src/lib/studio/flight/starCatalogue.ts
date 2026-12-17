/**
 * The stars an eye can see on a dark night, to magnitude 6, and where the
 * Milky Way lies among them.
 *
 * From the Yale Bright Star Catalogue, 5th edition (Hoffleit and Warren
 * 1991), which is in the public domain; packed six bytes a star by
 * scripts/stars/make-star-catalogue.py, whose header says how. Positions
 * are on the equator and equinox of J2000 at epoch 2000, to about 20 arc
 * seconds; nightSky.ts `skyTurn` takes them into a place's sky.
 */
import { starColour } from "./nightSky";

export interface Stars {
  count: number;
  /** A unit direction a star, x towards the equinox, z towards the north pole, J2000: three numbers each. */
  positions: Float32Array;
  /** Visual magnitude a star: the smaller, the brighter. Sirius is -1.46. */
  magnitudes: Float32Array;
  /** Tint a star from its colour index, linear red, green and blue, the largest 1: three numbers each. */
  colours: Float32Array;
}

let unpacked: Stars | undefined;

/** The catalogue, unpacked once and kept. */
export function stars(): Stars {
  if (unpacked) return unpacked;
  const text = atob(PACKED);
  const count = text.length / 6;
  const positions = new Float32Array(count * 3);
  const magnitudes = new Float32Array(count);
  const colours = new Float32Array(count * 3);
  const byte = (at: number) => text.charCodeAt(at);
  for (let star = 0; star < count; star += 1) {
    const at = star * 6;
    const ra = ((byte(at) | (byte(at + 1) << 8)) / 65536) * 2 * Math.PI;
    const dec = (((byte(at + 2) | (byte(at + 3) << 8)) / 65535) * 180 - 90) * (Math.PI / 180);
    positions.set([Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)], star * 3);
    magnitudes[star] = byte(at + 4) / 30 - 2;
    colours.set(starColour(byte(at + 5) / 100 - 0.5), star * 3);
  }
  unpacked = { count, positions, magnitudes, colours };
  return unpacked;
}

/** A unit direction on the equator of J2000 from right ascension and declination, degrees. */
function toward(ascension: number, declination: number): [number, number, number] {
  const [a, d] = [ascension * (Math.PI / 180), declination * (Math.PI / 180)];
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}

/**
 * Where the Milky Way lies, on the equator of J2000 as the stars are: the
 * pole of the galaxy's plane (right ascension 192.859 and declination
 * 27.128 degrees) and the way to its centre, in Sagittarius (266.405,
 * -28.936). A shader draws the band from them: a direction's galactic
 * latitude b is the arcsine of its dot with `north`, its longitude l the
 * angle round from `centre` towards `north` crossed with `centre`; see
 * `milkyWayGlow`.
 */
export const MILKY_WAY = {
  north: toward(192.85948, 27.12825),
  centre: toward(266.405, -28.93617),
  /** How far either side of the plane the band reaches, degrees, towards the centre and away from it. */
  halfWidth: [15, 7] as const,
};

/**
 * How bright the Milky Way is in a direction (a unit vector, J2000), 0 to
 * 1: a band about the galaxy's plane that fades as the square of the
 * distance from it over its half-width, wide and bright towards the
 * centre, narrow and faint (a third) away from it. A shape to draw, not a
 * measurement.
 */
export function milkyWayGlow(direction: readonly [number, number, number]): number {
  const { north, centre, halfWidth } = MILKY_WAY;
  const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const b = Math.asin(Math.max(-1, Math.min(1, dot(direction, north)))) * (180 / Math.PI);
  const side: [number, number, number] = [
    north[1] * centre[2] - north[2] * centre[1],
    north[2] * centre[0] - north[0] * centre[2],
    north[0] * centre[1] - north[1] * centre[0],
  ];
  // How much towards the centre, 1 there and 0 opposite.
  const inward = (1 + Math.cos(Math.atan2(dot(direction, side), dot(direction, centre)))) / 2;
  const width = halfWidth[1] + (halfWidth[0] - halfWidth[1]) * inward;
  return Math.exp(-((b / width) ** 2)) * (1 / 3 + (2 / 3) * inward * inward);
}

// BEGIN STARS
const PACKED = (
  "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" +
  "KyU/1bpbIiXkxuMu1STXjawpUSW808RqCiUUsOQ0OSVpxsgpsCQmWe6QVSXdztU3+yTyb+igcSVpxOsucCVCxL+55iRBTeezRSVS" +
  "dvCYaCUfkNYvQyX5beRDtyVMxOAojSRjHe9ckyU2p+8AfSVmkreieCXNiO6SxCWAwdtacSXIeMop+yUvzu89zyVvsu0sUiVdQ+lI" +
  "+CW+uOo9zCVUjekqcSWfPPA9OSV9Jspa2yWMcqyKICbLou4/fSaKxLssAiY7YbwnyyVZOOagfCVwIessZSYUcOONiibWgOeOdCYo" +
  "Z9kljiaSgLxsfyfo2dXVmCa4RsWacywz++xX2CZ8deyUVCWREOeP8Cb/d++OmCdJ1endUCdyteMrFidYhOOQOSeWeOIjoif2w5Yl" +
  "iSdOsNExLiiT3+pVhicEnOcxLygW2syC4Sfrra836ifas+Q4gyeTUtIiCSiOvK1csCcdcqaOwSjK5N87vycWceRI9yeLouAuLSj4" +
  "wOYr+idLoqsnnSfuSsaqByhTo+UrCSjMor0n6idYftoo9Chy5cc1JiinorAr/SeTf+LAKSjroukuHyiaiNwmzigw3cLuPCgPorks" +
  "0igF2uxENSisie2VNCjJbsHVcShIopIpDCilPOiSQihGVu0+mChPoeArVCjvXrtclSjZj9Ql3CfUI7Cj5yj0v+Z+zygQr9U5vSg1" +
  "oqkpvyhTotUqeSgLXtk5pihSgO2thSgYVeKUpChFYurW8ihhpNpHoyh+St4zpCh+SsovOindsOkyjSlz0upEyyiETLmRiSkwxemb" +
  "PylLieY4dCmkmO9UXilgeOAooClYrZI+NSqz2dMpKCro1tLD8ykVxN0qZihqFp3UECoZyNpbpynMe8yQjCn+XMgliimaTtUlCirk" +
  "seEvhSlOPe6u0ynKbvBSHCr3n+VQqymaRuduSSrnuJMgfCrmsrUzdCzF8tVqUSrJbJTRdyo4eOuWlCodbuTG0Crgme1SyirDkaQm" +
  "pyrYXcglviut4ezMdSsh1NRk+yo4juY08CrLfdojyiqiVO42ciqtKMXUIiuef91kOiuEiLE1cStIouCIVSu6h9wqXiuoi+BXgCtn" +
  "n7+daCsFhN1k1iucx700nitNn+1w0yqYJ8PXcivObeSe5ioiKdHA1ytAp9gl6is+qdlUNSzbw7UvqyusWORRMywZtuFgFiypmO3I" +
  "TCzjm+GdRSwOk+43nyzEr+jCmCyppd5UUiyyaN0jry8x9+Mlgywndt+Qryzah+hWlix0c+ecxyxGdrVTuywMY+pEmCxGRNBTUS3Z" +
  "xLiRADCG9uCJrC321+ckUC2TucmXEy35ittWJS0sjc2Cty1K0uefpC0/zNg3Qy08jtkoei/y8t+nOi1pcc6nbi2ljL0s6S2Hx8Y2" +
  "Yi0ddcGEKC3ZQ7CgVy6k3NqDvC1EndBMFS4tx+BI7y2wnuZOvy3Ldu6eQi5ryOIxiy5g1t7HOy0mJ6CNRC51u+6QhC3GNrxQHy4R" +
  "ntwqTS2MJ+CgJy73nt0kji5d0OwATC4psdCQ6i2JYvDZLy45lqqV2S3uT6cmSS7lptClgC4hws4vNy72k+ROmS2pK8GeVC53ldpI" +
  "WC64iOmOWS4zdewlGC4KQdyeey7cf+y2Vi6lYt0wly4FlOhSri5zpN0tpS6cne3Yzy0JJuwrvi7ymK2U2i7XnfA11C7cl+VQBS+K" +
  "sOgsCy9MsOla8y7PmMxB6S50jdY54C6setc6xi6ZXOvJGi8Um+9XLS+0n7s/Ly+Sn9pLMy9/mb03Ty+2rNqTWC9yoLxM8S6eT7PH" +
  "Wi82lsNLjy7aJdmSZi/slMmUhS+0oOIooDAm5+5QjS/yj+w3pi+/nuhNuS9El9Gjty/2lO1SwS9Hm6aXvy+zlq+Rwy+SlqJEyy+O" +
  "ktNJvS/2geIoIC/oKO7MXDCszOlEwy9TZO+sBzA9luNS2C9xbeQb3S3rDeeGGjAHl8tDHjBRluBMHDCEk95Mmi8VJ+iXVTDwf8+2" +
  "HzBLTe+WIzFk2+4vdzBve+okJjARQNQfrzAclchL0zAwqewsvDDrh+Y3sjBqduglvzBLdNXcvzA+c9rFoDCqVcOUMDGvurysZS76" +
  "C+pVDTF6l1bMATFzjrxEIDE7e7Id/TCIVK+UtjC3MZ4oxjEMzNxSwzF9y9SdSTFrgdsmeDFqne4tczHNlupRczHKkbw+WjF7fNlO" +
  "ojCmJuqaoTF4ltRBpjGjlslBnjExi95MdDGoa7CfBzKxxOYwlTHCbtI5yjFZkeAmqTGUa+CcGzJxtvBrBDKyqOkvNDG2J97QYDIS" +
  "x+w0SzKsvdsyzDEuXeOO2zEFZL7TLTKmoLwl4TF2RMJUJTIsS9RXkTLaj95LgTLnc+0nVzI+VOa/MzO40NtLgzJzZeI0+jJVue+P" +
  "RTI0ONuU2TKlkN1FwTJfe7UjrjK6YejFZTV589Sy7TNR2t/PbzNYruxKajO1rOOijTIMK9pGITPqZ+FxijNQtc7CwzNRxeaVTzPu" +
  "d+lwTDPGaOlpUzIfG+ImRzRa3r01hzPmiZxfqjOojL8zzTPLmtVHlzPvaNOUDjSRvOc9BjQytMu/xTP4h6shDTStp+9XdDSWzuI2" +
  "AjRElMrq0TNbTuw6EjQ+eMBLpTQwy+g9KDSRg9zWuDP3M+RTUDR4g6wg2jRyzMIwaDRAkNg+bTRvjsg7aTQQi9ysazSqgPAmmDRj" +
  "leoqzDQrr43LdzQxaOeSsDQ4k7algDSmaOiKsjSleOEl3jRlmOC18jQPouqhKjZW6e8AATWgo+oyNDXjtdA2YzUGuO5bEzVwgsK+" +
  "8TX21bWOKTW1aOZdrzVTvpZoTjVncd2CUjUrbsxMxjVruqyslzXMdcwfqTUGge6x4jW0nsdCljV7Y88tbTbe09Qq0zUDeuyruDWh" +
  "WtOdejRsFeDK0jWUX+iqwjXQUu6nhTZhydJTJTbolcgsfjakupsgiDcq6d8mBjZQXeQ81TUYOt1cHjaJTcSqTjYvYJzERTbOWuin" +
  "qDaEmtJziTZhedYsuTYJnds7xjaCouE4vjbenu1FNzZ9OdPHvDYWjNxTpzY8bu9uuzbEeJA/PTfKwuZc0Tatc+ks/jb6jd9K4jap" +
  "edZeUDZDLspmDzculs1S0TWTGtuW9jaMc7wfkzgz6OgAajfRltfHWDmu8NRhWTd1fO1guDe7ts5EbDd5ge10Wzclb+bErjbVJdjX" +
  "hTceb8IonDdid+2SsjcRhMKpojfzaJ8nsDeYbb8oEzh9rtNJTThrwT6C9DdVh+G7OzjMsO9I6zdVdEAvITW1CuyPMTghkOMu9Tgb" +
  "2eTh6DfVTOmXlTjbvODXEjiuWdQokTh2r8SxvDgHuclxtjj/r94fdzhEdqgnejjFbOGP7zhuuuI9wzhsn9CP5DhLsNNNcThfTs2W" +
  "xzdyIM2yvzixg9xbrzg3Zu9sNjl0u9kjgTnW0dovGzkNquk40DhCbb0Y4zh8btsmyDgTWfAuZTlauuI++DjLYcktMjn8i+olKTlo" +
  "f+YmNDl0f8ohxzgHOOBlZTkKhdIjNDnEXNR1tzkrtdLAtzlKrO42ejkHdO0vrTm4mNJnjDnFf+cdgzkxbNodlznldLiSsDm7ftSS" +
  "rzmXfKEhvDmggtAezTkHiW0cAjqvqG4lrznbZ+YyfjmRR+fUGjrpsO5AyDlPceTOsjqx2d/dKDr2quhCQDoIsdS+KjqLmd8oPzoy" +
  "n84jGzpnhMYd9Dn9Y+1aRTqTluEzUTqEmOnVijrEo+Au0Dr3uvChJjrFRexJWzp5YpGEjzoZe+qlvjrYle5ApzqLgukenzpyfsnP" +
  "WzoMS+M0Azo2LNaWzjp1iLok4zquhOAgJzvIrctUDztxmr//EDtCmOAu3jpTYuIyBjuTf38cAzuddccYsjoLPeBwSztemuczJTu8" +
  "fdwf4jqNTbCkXDtYlOUkJzunZolH1jtozejVSztbftwg9DqvPuy5bTtbhd03ZDvofe7Nozswot0phjt+jcAiLTs6SeCslTsgjqYg" +
  "lTshjuQ2OTsGTumdmDuQjuQ+jzt0d+YbkDt2d8sZoDseecYfmztVeNY0oDtMeNQpojuYd48arDsYedpK8DtKpusrxTtKfm8f7Ds8" +
  "mOJI5Ts2jbeR7Tuxj+7Qmjv0UOmiBzwRnpYf1ztfd+gcNDxdq95f4Txv3eSuMzunJNyaGDy5iuwrUDsgJ62EUjyMqe9CZjzUpNcj" +
  "OTxNfK4aMzymdu8bTTzchcUnCzwyV9tgPzy9dcw/XDzuevBNrTyDl84lODwbRusplDw8fXodlDw8fboAmDxkftAdADttE9ijpDx6" +
  "gO5QYjyKT4smajyYUeCO4jwYgs+ngzsfF+nd1zwuYOw9mj3Oz+5Dfj3cxuA12DyyTtstCz2bZegxPT0SYKhhpT2AlvAsqj2KjeqK" +
  "nT2pge6Auj2alOg2xD02meFQ0T3Ek9shEz65t8SQgz0NUtcWrj3raqY83j0tidpJDD7wos6X0z0/cnoh+D0teu9ymD26PduaJD7+" +
  "kc8raD4OtcrUfT6tt7OjZT7Gp+OTOz4JjuqJSz2CIr5HTz5YlOKXQz5Khu+6vT1fN7BDJz5ma+GK8TuODeZuUD7hgu+NND5UX+w4" +
  "Gz8s1dg0sj48sO/SFT85z9I3dz5OddwepT4nlOQt0D5Fp8UwdT5OYq6VqD6jgsu8mj4kc+88ZT4hTZqmMT4eMMOgHD8Wre1AAD/W" +
  "nMBtYT7kNdeVGj8WnO4hrT57SuWaxz7tT84jED9ggfC4JD+IikvrQj+xnN6VND7aINUkED9Bb+bLMz9veeyooz62Lu50Xz+GjfAr" +
  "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" +
  "Wkvpke/Q0krlNtbTNEsaXpcqZUtteOWzVkvEabgmxUsHseKNo0poH9e+rEsQjenK+ktesO3JY0vJQ9hGX0v7QeJyXEt7OdA/P0vW" +
  "K+En20vvb943D0ygiuiob0tKL9cuJ0yolt+ZD0oMD+A3+ksYXuco70vXReohKUx2WnN2vUzrt8/DpkwDq8Cw80sXNu+WsUwypuk8" +
  "fEz5edCZPkyZR80gDE0kyeDZZUwdXOci4UxQouxWsUySf+BPgEzmWOCWx0xMf7gxf03R1Nidv0xMYusuC037ltLY1kwaW+4hlkxo" +
  "Otaue00vw+NsAE3/b+nJSE1ko+vO4EwGTO8k2UxnRts4QU07keWXN01shNypME1zeujQNE3ace3KN0y9G+daOUy8G62ayk0jyu6w" +
  "gU2tp+fV5kx/PcNSMVA09dHYM02FWsgfBE29P88wc01Yi+vSE02DQNXOTU3sWbAhT02LWeOs9k1ZxtQ6dk3ycO6o4E0kuulDZU1b" +
  "VN0hjk3VaeA6U00VRe4iS01ePegnRU1ZO8so4k2Gl6c9n03XXszdnU1YWMfSZU1VNe+gm02ASeolqE31S9Mhj016PebCt009S43U" +
  "dE5SwOlSP05Dn6ZUHE7lg+2dL04oiu1n/E0SXdEj/k2CXMAju06fzuAABU4wWtqS7E3BS8goIU6uaOdV4U1xQewm+02+S9Ui9008" +
  "SNozlk5HtNaekU4TndXKZU6Ta+CUl05AgPArak4tW+zWqU1ZH7OBGk/LyerT9U7Yudit106go9OMp059d+tVnk70ZNEuVk7sNd4r" +
  "CE9Op+lUak/9xccwwk6ZUt8jG0+YkNs8Pk+Ip66Z105qWN3L2k4zUt4gDU/1aNwt805TVoYqOk8xjdKXKFBf4eWhI09xbOlcQ0/J" +
  "d++OEE/CUtyddU/PnO5QME8iXOkozE+GxOgofk/Ki5MpmU9/ntlZ/U+kxt1fp0/fidpI2E80rblSfk+XZuVSrE+xjL7Bd08qX+Ql" +
  "ak9xT+0h4k/9p9Q9n0+Qb+psmE99X+4p90+zp9KhW09xN9WcpE+IVuIq908TkcSy4U9KfeTI5k9Cdexi409QcejU1k9DU+kf+U9B" +
  "X85J10/NSN8iUlBMmN+j3U9qQp7JX1C5gtpIIFD3U8iPX1Bec+1oAFAeNeyXpFCClto3kVCthORR0VBarZI20VBarXc1F1CiMu/O" +
  "NVFLz+6i6lAIrNyXl1BkZOaikFDbXOxDwlDLhOowrVBYa9G/KVGtwebODlFAprbMuFBKYMJlxFCdXutexVCdXuwAr1BRTOIsZ1Fd" +
  "xe5I0VCVWemcK1FWiO1uOU+DD+KyFFFja+cm9VCnV8cnhVHYseOPS1EnetZeMFH6Y+gfoVEvsc9aAlFJNdC+0lGItujVT1FETsQp" +
  "r1EjmdTO/lFzxOOXMlGNOugsp1Fuh0dcelHtW8knUFJ/09I6kVHhWcMhklHhWccA81G8oO3QjVEYTOoielHhOuZz2VFKatDO0VEJ" +
  "ZO6mrlGESc0fu1HCSegmvlGVSekrHFIsk+nZD1Inhe4uJVI1lOPWxlGNSvAugFK6x9oyAFJqcrKYXlIUqbyi91IX3e6oAVIySd8j" +
  "glKrpNvMkVKyoqePR1KFWuWVuVLbp16WaFKXV8bVWVK6TOQldFLSVrNETlLBP9SA9lJbtdfQb1LIRdeg3lJTms7Dl1LoXOUfhFK2" +
  "TOpR5FJQj9szl1IJSuwnHVOGr9bS2lJeduG81lJJa9NTtlIASqjfxVJmT91u4FIMSuwnD1P4X+0fGlK9GLKaMVOobuBiN1McW8Mt" +
  "GVM6SdQoHlO2PdkkYlORXNx+gFN/Z9eyblOkXKCuQ1MLPcmcllPwcuTCbFPgTe4tfFOoUOTT51N8m/CjbFMMPrcgalNbPesk3FOD" +
  "gtYmZlPFL+Sj31M7bNduZVSlw+DELVQQptE73FPiYeWSalNDKulcoFMqOO2fDlRHeOlb+FPiaudXXlUg6d7A9VOkTtJe81NLRqya" +
  "gFPbIeouL1YJ8d8sB1S6SMMfGVRITN+mkFRHnNwuilSajOxVAFStMucjGlRwOccbJVSWO7skTVT5TOEfzFR0lumyxlR1X7p6ElV+" +
  "l/DFbVSALuW0k1X60+lZClUpg9uO61TbVMxBy1QiQtwg21REQdUhw1SmNKQgrVTrKejN9FQtP9exSVXEetCrLFXZXtWigFUdpOuY" +
  "eVWdmOK2BVX2OcAhT1XVZcY6mlVnl/AwjVXwhuYyKVWxP/Ak8FQ8KuRrPVUcSNlZjVUFfsjHvFVRg8CvIVV+Keop9VWHp9CiRFXV" +
  "Kdfgn1X5Su5Ae1X8MuwkZVWYJc0h4VXUUeus0lU/ReIjPFaoktYz+FUbR4AYdFYxoPDYGFaHUdvx1lZAyc03H1fX0u69t1axnttx" +
  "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" +
  "VWx2KOTSj2ysRO+uW2xRHuo08WyQhumow2xtLegqHW2eRu2rDG0iN9pLEG1kNulASW0YRLA3jm2vqdwzEm2aIddH322Y3Os+m21t" +
  "oe91om1NoaNRo20VpOuqtW0IvaQ1om2Gk97TbW2vQuTKHG1kHKAqu23coOtkzW2GdNlRIG7UxPCYaW7F4e9G5G3EVtxKtG3FKKLM" +
  "UW4bzfCjLW6xm8xfGG4ubvBM8229RO8sOG44nIqlOG43nK4A+m0zMOpi8m/S9+EAJ268McXUD24EJOY3Rm4pPObZnG6iuuloo24F" +
  "u5jR9W4/3dEsYm5LMMMmxm45sO1Ao27DRM2i9W70r+Go1m40eu8oMXBq9dpX2G7xSdxLKG9+jOTUwG7aINIlRm8QsMpLPm/1dePK" +
  "Tm8OaK7GHG+xLO5SoG80tLqMAW+2FrRVfm/QU7zDb2/0MePOim8GLshlHXCdz81mBXBct+k6n291LK9R6G8afNgs6G/PVePA7W94" +
  "VOMuDXAYf9UkzW+7JNvsLXCsbOMuVHAMru096HCt682SZHAblODak3B+ucpJgHA8jbAkPnCbM89kWXDnP+gjoHDCseM0D3CcGco2" +
  "dXCLQO2OXHBFKKAp63Au0ddUL3DdF9DahnAmPdOaf3CQLPBSt3A6XtTS2nDjidSQ5XBNjOY37XC7R93/KnGbbudm/nAkLsLUSXED" +
  "Wc/UWHH2bM3/IHFJK9SonnFTzOKxjXF5rcmDTHFpO69Qn3HqtexrU3F4LOBkh3H/Z8+ObnGRLu0k+XA0ELfQGXJX4ei0jnHUK8jG" +
  "IHJ23daqmXFZLO7XqHHrMLyaU3I94tK80HFpI+IicHJZ0eowUXJwpeFDaXK2wddTY3L6oNQ2X3LAhuqnQ3J4UeUyrnLf3/D/LXJQ" +
  "JM0kQXLIK91MTnJrJI8caHLcKcXd0nKiq9ksdnKgJOkygnIIJc0lHHKIDu8r63LemuGi63IwlOCNAHNmZ989+3K3OY2M5XI/JNwo" +
  "73KaJNkrBHNHL9kq/3JvJM4jUnM2fe7SPnPuUuw1bHP/jtw1N3PIKvBNt3KODeCRfXP4aJmvgnP8ceydznJ0DcIfxHN40OaiznNd" +
  "1OOknHNYc+pCjHOQT+Q2c3OhK+0ywHOae+7GLnRY4+6VMXShzdW6JXSpsK+aQ3RsvcktAXSXLtpCLXRbY9lhOHT4fOCSUnRubOaF" +
  "cHRnsOiXLXRMLK2Rk3Snr9OgjnQyo8MzN3RrG/AwknQMge1cW3QRKO7hoHTLiOrDf3TuKe6ewHQuS8aZ03TNN+1EPXV/udRvQXVU" +
  "s/DRYHW/wODFMnUEUOdXP3W9aO3VS3X5ZbaffHXEt9RKXnX4a+zIb3Ulhc2mVXWyQeoqXHXyQ8A9d3WtiNJCqXUv0IMwqXV3fMrU" +
  "v3WznME3/3XS13Kd6XXsb+GQ+nX/f+6sI3ZjtvBCOnZuisdTI3YwPOZKNHYUTd81SHYuWdBWZXYwWecskHbHguKTf3Y4J8aZoXZb" +
  "Q9Y1jHYyG+Mt53YRo+Y4/Xajs+jJ43YQWN85DXdJv5akDHdzve3P3HYgLLGt23bmJ9ZIF3f3Ueo2aHeJX8I1kXcrOt1Ek3c3KsZp" +
  "sHfkQOrYmne8JNksyHfmf98v13cwnYk+1Hd2i+qi3XfxlaAxw3dLNOm2vHc1K+goCXjYoMfYJ3jtktyqTXhdxuyeTHjOesJHaHjc" +
  "gtfKkXjXrM4AkXjXrMBtnngRr6S+vHhOtss+snhYgu2axnj7aqeiw3gmJPBgF3mTiLYsEXmAMrEjZHnXvdKVfXlKZdVcdnmRTNLE" +
  "cnk/L+ozlnn5jrJbm3kAgt6QfXmeI9UqtXmOcM3OxnlBkOq8wnnZZrZHonk8GeQ48nluz+gA43lnl+NW3Xm2TNmV4HlQSu3M6HkE" +
  "JddkD3oUKdsqKXptbu5jGXplNOpmTXoPhNCWgXrc1+tWgHrxt9szanpPQ9QvnXrrlei2mno1Xek5wnpmve5juXq6e8vMwXoumuKb" +
  "63qa4q/UFXvf1uBk+3p2K9ae/XpbK9ZjEnthVupnEntiVuVnKnvedO68Knt9RuXQFXvEIO2jL3vJU9PQM3uxUqaQT3tGRt4+cXta" +
  "hOlggXvjl+4iknvqzeWYd3tOUe+Dg3vTMscqvnuX4tiXjHseOuGamHugPOfYyXuCp+pJuHs+PNpLsntfJpou23sPcskq1ntBUOiY" +
  "53vUfr2WzXsrKesp6nvXKNaiA3wYPN+uJnwLvuRT9XsPFOZVLHyRi93PDnzUH++YHHwSKNYwNXw5beBmW3z9IteCe3yWTskrlnxe" +
  "ntqUonyksNx6knw+M+/YmnyyJ9CluXwmrehdrny1QuIAwXzHUdnG4nzs3tuyD30bS+/EEn0gJ9OCS33mZcqTYn2+i85EfH1JibXJ" +
  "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" +
  "I8rKrtltW8qwmN2Cj8q8beIuc8rHk+1Lgcpfk9lnUcpstu0hF8o50ualmspulbWee8p9rp0trMlm5c2loMpOpdquCMrP3OWROMsh" +
  "RMowX8twN+6uq8q3rdDF98rWd7WfIsuBVYo6G8upXOatQcuYSehS5cpkpecqL8u9et8ytcrex90gdMvYU+E1y8uPNddnTMuWgutE" +
  "7MrAwtJFgMsUYa2XzMooz+CIbMyvHtyN5stPO+8wjMtEet+iz8tJS9Bmz8tJS9Jmj+F8AeBNrcu6ae8w58ulWKCpocu3k5Yzx8sO" +
  "eaMpjcslrePMJ8xnRsaf6Mu+j9UrI8yQZOIn2ct9ouk7i8vwy90x2Mu3qOJPWswXSrc2cMxrROwqc8wMSLeq/cs5rtlU98tXs9on" +
  "Z8wZYpNVRMyjiNlVKsyPyuqfBc0nW+q8uc0xIeJE7My1dNw/Rs25P+6MBs2IbuHCwsx9rO8r6cynnu41G81Dg9Yrk81WP965bs0U" +
  "XM5qvszd0NaXHc2st8AjV827nPCKZc1zleOdY80ynuU9aM1qq+zZms3ghuQ6zc0LZdGYjc1rnsstl82vlOUwJM0R0tKm5sw64JiW" +
  "TMzi7NZRlM07tr+w1s19kNpGKs6fTeQl0c2/oN80982LgdWlqs3XwvBeVs4jYONNtc3my62Su86ZMtQ0Kc6ZkeJMUs5MeNKOVM67" +
  "fuEusc7FQLQohc6eZrJIh85PacY8y85JQL1Ujc72Zeyc6s48RrMopM6kf+ufbs1T6MKvRc770e3Qu85ZpdcmIM9RVu6wKc8kXdNJ" +
  "M8/rXd/BLc88bOfBnM+9Mue+V8513cY09c4gqtEoG8/8kNd/Wc8HYeSsM89uhKFSUs+Xaug0dc+yVeYy7M60veuONtCsHu/WMs8o" +
  "nNeUYs97gMhuXM+FkuhhVM+VnOUxYM9KnOrN5c82QudIUc+ms9Ymtc8qhOwz+s+fWeKi08/Gguo6xc8Uo8HI0M85o+qZ48/ClOOb" +
  "i89pyugyhNBbNOhQHtAIfNPhmdCdP+QuIdDDp5ijItDFp9Uo88+Rya5APtDapeyPvNAQR+077dCXO8+fUdD/sMokPNCLx+KvutB+" +
  "isKn6dD7cNajEtHYXOZF0dAfnNIpMdGcXMYr3dDnqd1pqNAPxu/WQdESZuWw1dBRvNw3OtEBdtAyMtErfr8qxdDeyOhiWdGpa+Bk" +
  "OdEIkO+KYtFjeeBda9AS48iBTNFpl+aYLtGQv9ePJdFsx8JYzNGuXu+aotGth9c1q9HiqsmTzNGemb+A6NEdf+Y9rtHlvN4qi9Ev" +
  "zute99HamL+bOtIRadRT7dG+wNRaadL/aeFgPNLRkNprdNPiGN5IRNIeru49GtLbx+9ycNKnpOGP2dKeUuI0NNPXL9xGctJou+vP" +
  "6dLlY86PitIgtc+RydLTiu1E5NIYj47KqtIvwJIvsNPQK9867NL3r9JhF9Nbmq+/mdNdPO7cK9MZpO6VG9OftuksU9PNkOgAi9Kc" +
  "4u43YNM5m9I8BtTRMeiO4tNKR9wsstOxcN5YstOcjFNIvdPQjtVp8tPqZO6UqNPPrrvov9MnoNAkqNMSt9bbq9O9uecu/9NugbGL" +
  "6tOLo+N5JdSSe+ZGq9Ncy9OyGtWiHehJftR0RLieO9Pv46+LStTOc+rW0tQ6LNox6dPhwuUrcNVOGLMv79MrxO0gLNQ/osUsYdRM" +
  "dOcqUNQIjMmbZtRjgOQ8mNSYWsl9XNSWouIwgNQciauIZ9XIIOmaytRbWcTEadSdtOl9JNTP0dYloNSol911qtQ/kNoxq9XKINus" +
  "mdS8ttAq+NT3adM3rdTlsbGYJtW+Ws2MjtSUytA+79Tgl+ItSdXUTb8jT9WnTttDpdWOK9bL19RpueAoYdVhSu6WetXXP+pOZdUQ" +
  "UOZjnNSw09HRHdW4m6TPTNXWcexsF9UQrOEsMNXaoOYAWNXpmN3ZN9UYwe5CUtWutNghgtUrjO3Kr9WbbOc6ztWXWMXX99UKSsu/" +
  "h9V4p8dEENVb2u87pdVFo+wmsdV3o9lWGtZoUtKrk9VCx9Sh6tVPmu/A9dXMluYo4tbgIad+Hdb9fua0EtZZiuKc+tWEqud7ENZG" +
  "mOpvptbKNNDUmNUw3NrOJ9bSreVoQNZunNWc1tWH4MO2j9aVodQgd9Yos92Hw9YJf/CYcdacy+xZUtYr2N6oU9eoTNyJAtdktNAl" +
  "WNfUfp0rNtdDpuI64ddpNebIi9cObuxibtcgpuG/eNeope4nsNeQfuDBDdiNWeiK39edldA6ZNdJ2Ohhs9eUws073dfPqNdEwtd5" +
  "wq6y69dYtNFADNhlpMsgt9dz0L09F9hvodaautc+1urFEtj4r+aNI9iOp8Swedg1bruditj7YOyW6taF7sAtFdjcw7PKUdgWo9yR" +
  "i9gobqeQLtjSwO1YV9houdnXyNjPZNq+f9gXtsxcjtjtues8ntiftOM4ptjAsddzAtnabcst5NhEk+5REtn6apiBU9kyROQy9NhO" +
  "merHm9jJzuk9c9gU3+5sQNvZDOmklNmqQ+VGQdnEouIs5dlPL3Ye0tiK2OgtdNmZh9uTSdlAuX52Q9khweOeYdlYuu7S29k8V+yg" +
  "6Nj24eLRGtn+2ufOk9nHrcG3jtlMte0e5tlynuaPJdxkDO3dMdoZZtord9qqZstYPNqrtuU4JNo7xudMptqSZe46m9rle8+lj9ow" +
  "q7RajdrYs+xmktq9z+0urdqexdApGNv8ceZ3XduwQNWXqdvXKctOmNqX2btG5toAxt/NPdsTkLUlXtuGkt05BNx9KM5dz9ynE/Be" +
  "XNsissbSA9y9PJmWXdtowukinNvelMg93dtffM/SdNzjKdZn79qZ6tg57duipeQry9wNIdYsAtzBlKleDtwukN84Jtxtfr6RUdy7" +
  "atkmLtwmns0wONzvkujLgdxzUOCiL9xMotMkMdytoe2UStxYjtR6V9yxgNecSNyGlu8kdNw0ZtXYW9rM8+CYRNwkq+afitwRaeqW" +
  "Ydyhlq0sktpU8++OsdwPU+nLU93YIaNCrNy9lPCudNzOve6pKt0oNsNNodzyreGKs9xlwGI7ytxUu+YmD91wlcFS1tyXx94okt1A" +
  "SOEoGd4vHt6ih90PXLhdit1nYe42UN3wo8+oc92wq7ub9N1wQdVVOd1W0OnZA93M3uNIoN3ultZjod3ulryajN1QsIaZz91+cq0y" +
  "0t3ZeMHXId5BPs/K1d2LiOMwZd3j0cNoud3jsNC2Y93y16OOGd5VW+wrw93ls8QnN971T8+Wfd6aNtSj1t0GxOPEZ94USuK8KN7X" +
  "ke9dWd4obuydCd6Vwc1bjN63WbfWet7/d/BgPd6pvtNGm94reOIqFN/dLKqv4N5hR9y2fN4tqOl6st45c8pSmt6JpsaFE9+CZumi" +
  "zd4gv8sk59xg9egy0N5BwOCg6t6Or+DKCN/np9LGON+Dk9eiOt/gkeM+bt+ZWudkc981cuHFyt2P8t6ilt8zaexEQt9ww+Zh1+B0" +
  "EtZjZN/kv+83Xd8lyOpQXt/3xe2aEOAXN+lhf9+MurI0ud9qj+CPsd/An9u+1t8bhtlgtN8/v+KTA+CwivBMO+AfUsiLvN/Ex+Qj" +
  "FeB9m+bTcOAzSe6h+N+Vw8oth+AOSdtb5t+I1OG+N+A8s++UNuCkwd0d7uAqMteruuC3d+12yODDY81Dq+HuF+ZtYuCY0Osr0ODT" +
  "h+TXJOEkReK5EuEnVeaZheEUJemoD+F9Z7YxJOEAUteg+OB5iO5oreDIy+2V4OB5vqzXROFvXMPTKOFZrOtqOuEat9iohuHbYdsz" +
  "LOHDw8TPX+JEHNPQteHTb8OQiuH1quQo1+FojslMI+GX5exaLOK6RutfUuLtR9pe0+EtzOgmXuIyTO+UXeK4WN/A+uAc7+0rzeI/" +
  "NOhFTeL9qpyVGeJQ1eU9k+I7jsNkx+KhYtmnzeJsatrWoeIbtqxZ0OJ2h7JnMOM+Usk4MeNrZt8miOP7M8BFPOOSeeslGeMGuLs+" +
  "leP4P/D/L+OhscEnW+Puj+/XEeNbz+/DseP1Rc00SON/vtIxcuNhtutkv+ODeeyOd+NpxukjTuMC2YVIv+N1iuvYbeNf0+a8v+Pt" +
  "oeObtOMnruae9OMOaLyMy+KG7e7IcuNC3NcuF+TCX+TV7eMqnLahFOS+cvDMEuSvidc3V+SuRekts+QJI7tjTORYYt6m6uM9xueg" +
  "TeSvbeFPQ+SFoudSfOQicudGHOUmHdzNXuQ5peZRf+TxeuHEseQySuWpzuR9Q+FZvuQgYKyW2OTaYenCgeRvwuRSleQmtO4qG+X8" +
  "YMON3eTJtNskxuR0xds56+RDp942AeXUrepSKOWLn+7LU+WeocXU8OQE398nPOUwwtmTteVvRdugu+W5T+83nOUTeJOF8OU3QOOa" +
  "GOVa5J0cauSF8u+OguX81eI+MuZvY+da2+UUx+gvRuZVeumhC+bXwLWLb+bHWuhIYOfvEa2WL+bNts+emOZQZMghaOaIwOLQtubU" +
  "dMlDkuZ5udJEtuZ5m+BQ2uY1iOZL8ObSnOxSCOcwg9WaIedNaKpSvuZL2MpQDelbCtt97ebC0eVHY+cFbNdzJeeLvdXSeOfqXtmR" +
  "f+fTgebClecrZcqKg+cTiNvWqOeFa+xLiedruuczfOfNyMgm0+cFa/BH/ucHUb4tqueHuuHRuOdytuYy2+cLjoTL2efgqMpiAOgV" +
  "c9Wh6uesmL6n6ucCle5t8Od4pLhdvOeY07b/dOdr5cWgOujOcvDYRujVb+MxMeijoNu/XegQaZJPlei5PONuqOfa5tebfegOVNI2" +
  "++fU2O5RZujRg+Uy5Oj3I+WYB+n5HOK7FOjt1r1mUuggxrsmbuhR1uLK3ejpqtMv6uiVmNtXK+kynOkoeum6bNRX0On8J+1Zlunc" +
  "SpYmVenzqOJcb+nepNQhP+laz+cliOn4m+YzoenreeeoBuoES+A6TOrKMcBOwumD0Op7H+oskeI33+nm3Owsi+pkSeGWNuu+E+5Z" +
  "Eup92s/jseqNifAm0eqIV98pROs9L8mceOor2e7Z3OrcgOOy3OqokuRU3+q+i+bCieoT6NNeQOu5duKSQuvvfMks/+o1y+knQusx" +
  "kOorCet90uM4MeuAv+QvfevaWe8ktesvK+XEheu1fttJwevCR8K7resxh83CsuuLf5WUl+vvpemvW+vE2dvQV+vp271U0OtGbLwr" +
  "qesxqecsvesFwNbPIew2PXAlj+tL2dq/leuT2NU66usLpK1eKOwVUcM3KuyVT9LG/+uym+gAD+zdnukoROypZeohb+yfT91KeOy1" +
  "UdBiT+wtr+OWe+zQiKY6juyNb+Amcewvr71gjuyIkOnQxuzQlu6Rp+xHyN5BmezG0qDP0+x7o+7Jaezi5syOt+x/1NNLHO0wXONj" +
  "1+3DEeFRxOzW0Nllj+y+4+FY8ew3sdyjNu2CWN8izuxp1tynNe0HYtyCOu6ZDdXFGO2vqO2l3uwD2urZIu17uMO9ce0yRcyCIO2g" +
  "wOI2l+3MRNWOSu0WvecyV+0g0bpOp+3Abdykge2vtbjEqe3udLmUq+0kc+qm6u27M91u9e1MKpK9te1WeOiKSvC8BemYl+1g0eyP" +
  "DO4Tbe6c5+1S2eiwQu7gdN0sTu47iN0wC+88Gdtzge5IYdadhO4Gfq8tfu5bkdIlde5KqMwyaO4vwsUox+6uPuVWJO/VG+lY2e7I" +
  "XOKV2u7Ede6WGu/MLdx19O4eeekuA+/CbOmT2+5HysGYKe/1gcgvh++aI8IvBu9dxsU7Au12+tovwu8EIOJGZu8/huhmn++thsyb" +
  "w+9YSOCRm+9Ire/D3+8jQrOZS++m5OCqy+/4f8YAy+/4f8FY9e/HQbfPe++h3OBX2e/7jOPN9e9yWe5T2u8Ppuqv/u9NhuBY2u8U" +
  "06xu6+/Zw7/aHfDQcM0sAfBTruYuRPD/Ub0zau8M8OtBFvBUvcMpifDZJ8zTO/CDx60zb/CTuOxCuPDCfe2V++8a8OE41vCMYthe" +
  "p/CI0OeS//DhXe+V9PDVf7UpZ/Bo7OY3LPH3UuufPvFFRuw4C/FeuOgjYfH8edOkUPFOycdKB/G86NRZk/HzUOY3lPHDm+uO7PFV" +
  "Lu/EifHG0NjQpvGJt84e2PFlVOy0SPEx6+rPivFu2tg45fGJWbkn2/JCDLhG7/GxlOd63/H4vsK31fGUzO6PCvJnj6IpPvLbPO9s" +
  "QfJSPXvSCvI1udokF/KuqcwxIPKllO2hEPIXu+4AZvIZRc6ZavI4Zcm7UPL7qpSIgfIguO7Gx/LpM86ogfJ5u9SSyvLMPeG2oPMM" +
  "Dtwj+PJPkbpk4PJav+lW8PKDobKdH/MbZNqQJvMCbOYtTPMEN6U6O/M2te2ZfPOrbLTPjvP9oqSPvfNPSN/BhPOBz9+nn/Oqu+46" +
  "zPP+Ve+NgPMm3qabAfQ+UcIuzfO+1+SA/PP8jddiBfQ4dazW6/OZvdDOHPNC9sqwGfTzl+WiLfR6b+oqNfSkv+pMYvR/aZ43Z/Tb" +
  "aOOkSvRsueqjevToeOiKfPSJjM8ydPS7tO1cnfS4UbqTxPTHO+dIlPSzs+gtsfQru+Qks/S7xtDk6vTfVV874vSJneF10PQ9xd8p" +
  "vfNr+e22MfWukOhSQ/UZVuFLPfVegd+UWvU2XOavffX5NLiUV/T198nBifWJN+bAdvVIhOu4WfX80NLAkvX2VuK5m/VMee6WrfUy" +
  "vKkp0vVRYu+QzPXPvNU79PWUTtVPM/YfHuJWC/YCReqeBvZuhcQmKfZAM93DAfbwp4XZ9/WV39mwFPYvx8icLvaflYcuQPYOdd9Q" +
  "jvYaQrxchfY7XsKMj/avSOQzn/bpN+tilPZhjcTPmfY4pMu4gvaB1M4vqvYOnvBM0fYBV+SKsvb4wdy/tvYbxude4PYGg96NA/fj" +
  "YaqsEfcNWOy1GvcLQ+piB/dXjNbFGfcPYMlzJPdFRuvUvfY368CCLfemP7GYHvf4jd4qEPdi1OdTPfcFmee4Mfftve5ea/dmjNc/" +
  "kPdExsRPsvdO0eOXufe8j+uX4fdld7vO//eKRemoGvgHe+I4KfgTc7qhWfjSJ+Zl7/eS6esATPi6QO6cb/gtLbRaVPgCddTSHfjR" +
  "5ONKY/irhKuOTviuy+JmhPjwcsAjkPjwReJeffi1xc7ZUvqVA+Gxrvi7UcCjtPhUctEwu/jbbNSCyPi2eOJZyPhLZu7Kpfje4MqG" +
  "zfgnxd+Z3vjXu+rG8/inh9SqAfnDocZDCflBq+TIHfmeWeWEDPlNtulgO/k+rdwnXPmcathGa/lpY7OgcPmDkdS1V/mF1ePapPkz" +
  "NujR1vkmL+SdwPkOruMnwPmU2NHa2PlJocBv9/mkYsDFEPoENeJaLvrVLOWUH/rJgdA1KPoHvegyQfrKo+8sTvoSibydL/oQ5ORF" +
  "fvo+JuYhhPolksSQrPpE088m5frNt9mYQvvxEep2Mvs2Sr8pI/or/ONJQPtBYsk0Sfv/n9zSX/uNrNG8aPs5fuxQhvtRau+6ffs5" +
  "ueQ8fvujr+WZkvtkQ8k6jfvj5evmzfv9guZeKfysEvCMB/xsbeaZEPxMP8o6A/wSwq+XAvwvv+osFPwrmuIyHfyJvb0oS/zHx9ss" +
  "aPzGa9JKcPwAiLhlbvzDje9GTPwU6+4/VPw/6e+LVPxo7pyZj/xiUtuThPwNv7gqpvxjb+2WufxcZtzPwvypZs2EyvxPiu08z/yI" +
  "gsNG4vwHatq77vxQa8MuC/2xjtTaR/3xD+ihMf1nJOi+J/3CqdCRMf0BZtkqhP1vZdtOhP0EwtChlf31hNP/n/363u4uvP2RONcf" +
  "s/1q086hvP0Pb+iesv210eHX2/0SfOGQ2v1v4NMxCP7+V8UzBP572N91IP6HgelCKv7Ns+2BKf4Fqe9FRP7Qce6jUv6Ea+jJdv4+" +
  "jerYd/4bZdckmf5aC9WOkv4qhOLLqv4xm9TSq/67a+yysP6Rj9tEuv40c+invv6De+6dAP/G0cSsEv8ngOTRNv+m0fBHNv9Zw/Cm" +
  "ev+rvO93fv85z+Jjh/92Ju89kP8jC+ibkv+OJNI4mv/Bo8jRuP8VyczpxP/xes6Pz//8NNaj0/9Lz84r4f/CibRc6P8RVuXS/P+8" +
  "IsMqMQCVOueNPQBpOOLSSQBlEsuxSgAS1+JbUwCxe9UmYwCEpuh1WQByd8DVagC7VdIjcgARjOVPdgAB3uyfqgBYZ8QtwACV2OxQ" +
  "xQB+aOmgzQANcdDV1gCG3+ad1QBmGuQm6AAz1+op"
);
// END STARS
