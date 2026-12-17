"""Regenerate the packed stars in src/lib/studio/flight/starCatalogue.ts.

Source: the Yale Bright Star Catalogue, 5th revised edition (Hoffleit and
Warren 1991), CDS catalogue V/50, every star to about visual magnitude 6.5.
It is a work of the United States government and in the public domain; CDS
and the Smithsonian's telescope data centre serve it with no terms on its
use. The fixed-width file is the same from either:

    https://cdsarc.cds.unistra.fr/ftp/V/50/catalog.gz
    http://tdc-www.harvard.edu/catalogs/bsc5.dat.gz

Download one into an empty folder of its own, unpack it, and run, from the
repository's root:

    python3 -I scripts/stars/make-star-catalogue.py <catalog> src/lib/studio/flight/starCatalogue.ts

It keeps the stars to `FAINTEST` and writes them between the module's
`BEGIN STARS` and `END STARS` lines, leaving the code around them alone.
The catalogue is read as data only: fixed columns, numbers parsed, nothing
else taken from it.

Each star is six bytes, little-endian:

- right ascension, J2000, as a 16-bit share of 360 degrees (20 arc seconds);
- declination, J2000, as a 16-bit share of -90 to +90 degrees (10 arc seconds);
- visual magnitude V as (V + 2) * 30 in a byte (0.033 magnitudes);
- colour index B-V as (B-V + 0.5) * 100 in a byte, clamped to 0..255;
  a star the catalogue has no B-V for is given 0, an A0 star's white.

Positions are the catalogue's, at epoch 2000: proper motion is left out,
which moves no star in it by more than about 0.05 degrees by 2030.

The Hipparcos-based HYG database is not used, as it is under CC BY-SA.
"""

import base64
import re
import struct
import sys
from pathlib import Path

FAINTEST = 6.0
BEGIN, END = "// BEGIN STARS", "// END STARS"
LINE = 100


def field(line: str, first: int, last: int) -> str:
    """Bytes `first` to `last` of a record, counted from 1 as the catalogue's ReadMe does."""
    return line[first - 1:last].strip()


def stars(path: Path):
    for line in path.read_text(encoding="ascii", errors="replace").splitlines():
        ra_h, magnitude = field(line, 76, 77), field(line, 103, 107)
        # A few entries (novae, objects since dropped) have no position or magnitude.
        if not ra_h or not magnitude:
            continue
        ra = (int(ra_h) + int(field(line, 78, 79)) / 60 + float(field(line, 80, 83)) / 3600) * 15
        dec = int(field(line, 85, 86)) + int(field(line, 87, 88)) / 60 + int(field(line, 89, 90)) / 3600
        if field(line, 84, 84) == "-":
            dec = -dec
        v = float(magnitude)
        if v > FAINTEST:
            continue
        colour = field(line, 110, 114)
        bv = float(colour) if colour else None
        yield ra, dec, v, bv


def pack(entries) -> bytes:
    out = bytearray()
    for ra, dec, v, bv in entries:
        out += struct.pack(
            "<HHBB",
            round(ra / 360 * 65536) % 65536,
            min(65535, round((dec + 90) / 180 * 65535)),
            max(0, min(255, round((v + 2) * 30))),
            0 if bv is None else max(0, min(255, round((bv + 0.5) * 100))),
        )
    return bytes(out)


def main() -> None:
    catalogue, module = Path(sys.argv[1]), Path(sys.argv[2])
    entries = list(stars(catalogue))
    text = base64.b64encode(pack(entries)).decode("ascii")
    lines = [text[at:at + LINE] for at in range(0, len(text), LINE)]
    body = "const PACKED = (\n" + "\n".join(f'  "{part}" +' for part in lines)[:-2] + "\n);\n"
    source = module.read_text(encoding="utf-8")
    pattern = re.compile(re.escape(BEGIN) + r".*?" + re.escape(END), re.S)
    if not pattern.search(source):
        sys.exit(f"{module} has no {BEGIN} ... {END} lines")
    module.write_text(pattern.sub(lambda _: f"{BEGIN}\n{body}{END}", source), encoding="utf-8")
    brightest = min(entries, key=lambda entry: entry[2])
    print(f"{len(entries)} stars to V {FAINTEST}, {len(text)} characters; brightest V {brightest[2]}")


if __name__ == "__main__":
    main()
