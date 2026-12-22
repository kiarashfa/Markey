# Third-party material

Markey includes or relies on the third-party material listed here. Each item stays under its own license, and the KFA Source-Available License does not apply to it.

## Software

Software that is delivered to visitors, either as script or as the generated stylesheet.

| Name | Used for | License |
| --- | --- | --- |
| [Astro](https://astro.build) | static site framework and the client runtime that loads interactive components | MIT |
| [Svelte](https://svelte.dev) | interactive components (catalog, compare tool, garage, build-a-car, calculators, wind tunnel, search) | MIT |
| [@astrojs/svelte](https://docs.astro.build/en/guides/integrations-guide/svelte/) | Svelte integration and client-side loading of those components | MIT |
| [Pagefind](https://github.com/Pagefind/pagefind) | site search (the index is built at publish time and the search script runs in the browser) | MIT |
| [Tailwind CSS](https://tailwindcss.com) | generates the site stylesheet, whose notice is kept in the built CSS | MIT |
| Aeolus T-1 | the structure of Markey's browser wind-tunnel solver follows this browser lattice-Boltzmann solver: the D3Q19 velocity set with opposite pairs adjacent, deviation-form storage so a float32 texture suffices, packing of nineteen distributions into five render targets, and generating the GPU shaders from the same table the CPU reference uses. Its author also documented the TRT stability trap noted in `src/lib/windtunnel/lattice.ts`. Markey's solver is its own implementation. | used with the permission of its author, who allowed it to be used or modified for this project |

The underlying methods (Qian, d'Humieres and Lallemand D3Q19; Ginzburg and Adler two-relaxation-time collision; Smagorinsky subgrid viscosity; momentum-exchange force integration; and the Clift and Gauvin drag correlation used for validation) are published science.

## Fonts

| Font | License | Source |
| --- | --- | --- |
| Barlow (400, 500, 600, 700) | SIL OFL 1.1 | Fontsource package `@fontsource/barlow`, self-hosted and bundled into the site CSS. Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow) |
| Barlow Semi Condensed (600, 700) | SIL OFL 1.1 | Fontsource package `@fontsource/barlow-semi-condensed`, self-hosted and bundled into the site CSS. Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow) |

Barlow and Barlow Semi Condensed are also used to draw the social preview card (`public/og-image.jpg`) at build time. Their license text is kept in `scripts/brand/fonts/FONT-LICENSES.txt`.

## Data and services

| Name | Used for | Terms |
| --- | --- | --- |
| [Wikimedia Commons](https://commons.wikimedia.org) | photographs and manufacturer logos, credited per file | the license recorded for each file (see Media) |
| [Wikipedia](https://en.wikipedia.org) | specifications from generation articles, cited at the revision they were read at (307 entries in `src/data/references.json`); text and specifications drawn from Wikipedia are used under CC BY-SA 4.0 | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| [Openverse](https://openverse.org) and [Flickr](https://www.flickr.com) | photographs found through Openverse and hosted on Flickr, credited per file | the license recorded for each file, confirmed on its Flickr page (see Media) |
| Wikidata | entity identifiers and image resolution (as stated on the site's attributions page) | CC0 |
| [US EPA and US Department of Energy, fueleconomy.gov](https://www.fueleconomy.gov) | vehicle data (13 references) | public domain (US Government work), as recorded on each reference |
| [US National Highway Traffic Safety Administration, vPIC](https://vpic.nhtsa.dot.gov) | vehicle data (17 references) | public domain (US Government work), as recorded on each reference |
| [Natural Resources Canada, open.canada.ca](https://open.canada.ca) | vehicle data (1 reference) | Open Government Licence - Canada, as recorded on the reference |
| [Rijksdienst voor het Wegverkeer (RDW), opendata.rdw.nl](https://opendata.rdw.nl) | vehicle data (4 references) | Dutch open government data: 2 recorded as public domain and 2 as CC0 |
| Google Analytics (loaded from `www.googletagmanager.com`) | page-view statistics in the published site only, and only after the visitor accepts analytics in the cookie bar; the page address is sent without query string or fragment | Google's terms apply |

Apart from that, it calls a third party only for a visitor who uses cloud save: Google Drive or Dropbox, straight from their browser. Everything else it fetches comes from its own origin. Citations are shown per page as a numbered reference list; the shared bibliography is `src/data/references.json`.

## Media

Photographs and logos are credited where they appear: the credits on each image give its author, source page and license, taken from its data record, with a license note on every logo. The records are in the `credit` field of each image in `src/content/carData/`, `src/content/brandData/` and `src/content/conceptData/`, and the site's `/attributions/` page explains the arrangement. 752 images carry a credit: 715 photographs and 37 manufacturer logos. 551 come from Wikimedia Commons and 201 from Flickr (found through Openverse).

**Photographs (715)**, each under the license recorded on the image:

| License | Count |
| --- | --- |
| CC BY-SA (4.0: 253, 3.0: 91, 2.0: 44, 3.0 DE: 3, unversioned: 2, 2.5: 2) | 395 |
| CC BY (2.0: 173, 4.0: 9, 3.0: 9, unversioned: 5) | 196 |
| CC0 | 55 |
| Public domain | 69 |

**Manufacturer logos (37)** (34 SVG and 3 WebP) are the trademarks of their owners and are reproduced to identify the manufacturer (nominative use). The Commons source page of each is recorded together with a license note. Manufacturer names, model names and logos appear only to identify those manufacturers' vehicles, unmodified, and nothing on the site implies any endorsement, partnership or affiliation. The logos are not covered by the KFA Source-Available License.

The PayPal and Buy Me a Coffee marks (`src/assets/paypal.svg` and `src/assets/buy-me-a-coffee.svg`) appear on the About page to identify the donation links. They are the trademarks of their owners and are not covered by the KFA Source-Available License.

## License texts

<details>
<summary>MIT License</summary>

```
Astro, @astrojs/svelte: Copyright (c) 2021 Fred K. Schott
  (Astro also carries parts that originate from the SvelteKit and Vite
  projects, under the same MIT terms: Copyright (c) 2020 SvelteKit contributors;
  Copyright (c) 2019-present, Yuxi (Evan) You and Vite contributors)
Svelte: Copyright (c) 2016-2025 Svelte Contributors
Pagefind: Copyright (c) Pagefind
Tailwind CSS: Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>

<details>
<summary>SIL Open Font License 1.1</summary>

```
Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)

-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

</details>
