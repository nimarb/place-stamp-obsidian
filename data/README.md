# Bundled place data

The bundled snapshot uses `cities5000.zip` and `countryInfo.txt` from GeoNames, downloaded on 2026-11-27, plus admin1 region names downloaded on 2026-11-28. GeoNames provides the source data under CC BY 4.0. [GeoNames downloads and schema](https://download.geonames.org/export/dump/readme.txt) · [GeoNames](https://www.geonames.org/) · [License](https://creativecommons.org/licenses/by/4.0/)

| File | SHA-256 |
| --- | --- |
| [cities5000.zip](https://download.geonames.org/export/dump/cities5000.zip) | `6a28a2cadbb4b74f4bd415b56c248c43c52154f81d1c4fcdcd78c8596aefa211` |
| [countryInfo.txt](https://download.geonames.org/export/dump/countryInfo.txt) | `79f8f59ea01cbb40438bf1856dd6c2ff201f03f8fc72d0530b2646aaf603ef04` |
| [admin1CodesASCII.txt](https://download.geonames.org/export/dump/admin1CodesASCII.txt) | `2e4867f5397acb056ea26377601b57af37cb4c81399770225018e9e439e91ad3` |
| [map-units.geojson, Natural Earth v5.1.1](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.1/geojson/ne_50m_admin_0_map_units.geojson) | `b8d421aca6e9e08e8cdf09cc26af111cc3e0deba4fe915611d58ade71e8a4db0` |
| Generated geonames.json | `8d92654f11e6b0e4009add3461d858573c1ce0ba6f333d32e8234312fa9ec8ab` |
| Generated boundaries.json | `8f0910f767fd197e397cfbc321f5400d0ea45f74f760c22236662db7a8737259` |

To regenerate from the four pinned inputs (use the filenames above), run `bun run data:generate <input-directory>`. Upstream replaces these extracts periodically. To refresh the snapshot, review the source digests in the generator, regenerate, run the tests, and record the new date, counts and digests here.

The generated table contains 252 country labels and 64,486 cities in 245 country groups. Retained feature codes are PPL, PPLC, PPLG, PPLA and PPLA2–PPLA5 in class P. Each country group is an independently gzipped, base64-encoded array of rows sorted by GeoNames ID. Each row holds the ID, Unicode name, latitude, longitude and first-level administrative code. Coordinates are integer degrees multiplied by 100,000 and rounded. A point lookup decodes the candidate country. A text search indexes city labels and regions for the lifetime of the picker. [Generator](../scripts/generate-geonames.ts)

Natural Earth’s public-domain 1:50m admin-0 map units supply polygon rings, including holes and pieces split at the antimeridian. Coordinates are rounded to four decimals, delta encoded and compressed by ISO country code. Each polygon retains its bounding box. Unmapped units, points on an edge and ambiguous overlaps are unresolved. [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)
