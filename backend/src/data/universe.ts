import { getSetting, q, setSetting } from "../db.js";

export interface Asset {
  symbol: string;
  name: string;
  market: "US" | "IL";
  kind: "etf" | "stock";
  asset_class: "equity" | "bond" | "gold" | "commodity" | "reit";
  currency: "USD" | "ILA";
  active: boolean;
  sector?: string | null;
  /** pick: the optimiser may buy it. past: left the indexes, kept for backtests. view: shown in Market only. */
  role?: "pick" | "past" | "view";
}

type Seed = [symbol: string, name: string, kind: Asset["kind"], cls: Asset["asset_class"]];

// ─── US ETFs ────────────────────────────────────────────────────────────────
const US_ETFS: Seed[] = [
  ["SPY", "S&P 500", "etf", "equity"], ["QQQ", "Nasdaq 100", "etf", "equity"], ["VT", "Total World", "etf", "equity"],
  ["IWM", "US Small Cap", "etf", "equity"], ["EFA", "Intl Developed", "etf", "equity"], ["EEM", "Emerging Markets", "etf", "equity"],
  ["XLK", "Technology", "etf", "equity"], ["XLF", "Financials", "etf", "equity"], ["XLE", "Energy", "etf", "equity"],
  ["XLV", "Healthcare", "etf", "equity"], ["EIS", "MSCI Israel (US-listed)", "etf", "equity"],
  ["VNQ", "US Real Estate", "etf", "reit"], ["GLD", "Gold", "etf", "gold"], ["DBC", "Commodities", "etf", "commodity"],
  ["BND", "Total US Bond", "etf", "bond"], ["TLT", "Treasury 20+Y", "etf", "bond"], ["IEF", "Treasury 7-10Y", "etf", "bond"],
  ["TIP", "TIPS", "etf", "bond"], ["SHY", "Treasury 1-3Y", "etf", "bond"],
];

// ─── S&P 500 + NASDAQ-100 US Stocks (by sector) ────────────────────────────
// Stocks appearing in both indices are listed once.

// Technology
const US_TECH: Seed[] = [
  ["AAPL", "Apple"], ["MSFT", "Microsoft"], ["NVDA", "Nvidia"], ["GOOGL", "Alphabet A"], ["GOOG", "Alphabet C"],
  ["META", "Meta Platforms"], ["AVGO", "Broadcom"], ["ORCL", "Oracle"], ["CRM", "Salesforce"], ["AMD", "AMD"],
  ["ADBE", "Adobe"], ["CSCO", "Cisco"], ["ACN", "Accenture"], ["INTC", "Intel"], ["IBM", "IBM"],
  ["INTU", "Intuit"], ["TXN", "Texas Instruments"], ["QCOM", "Qualcomm"], ["AMAT", "Applied Materials"], ["NOW", "ServiceNow"],
  ["PANW", "Palo Alto Networks"], ["MU", "Micron"], ["ADI", "Analog Devices"], ["LRCX", "Lam Research"], ["KLAC", "KLA Corp"],
  ["SNPS", "Synopsys"], ["CDNS", "Cadence Design"], ["CRWD", "CrowdStrike"], ["MRVL", "Marvell Technology"], ["MSI", "Motorola Solutions"],
  ["FTNT", "Fortinet"], ["ADSK", "Autodesk"], ["ROP", "Roper Technologies"], ["NXPI", "NXP Semiconductors"], ["MPWR", "Monolithic Power"],
  ["FICO", "Fair Isaac"], ["IT", "Gartner"], ["ON", "ON Semiconductor"], ["CTSH", "Cognizant"], ["CDW", "CDW"],
  ["HPQ", "HP Inc"], ["HPE", "Hewlett Packard Enterprise"], ["TYL", "Tyler Technologies"], ["ZBRA", "Zebra Technologies"],
  ["TER", "Teradyne"], ["TRMB", "Trimble"], ["NTAP", "NetApp"], ["PTC", "PTC"], ["GEN", "Gen Digital"],
  ["KEYS", "Keysight Technologies"], ["FSLR", "First Solar"], ["ENPH", "Enphase Energy"], ["SMCI", "Super Micro Computer"],
  ["DELL", "Dell Technologies"], ["GDDY", "GoDaddy"], ["EPAM", "EPAM Systems"], 
  ["SWKS", "Skyworks Solutions"], ["AKAM", "Akamai Technologies"], ["FFIV", "F5 Networks"], ["QRVO", "Qorvo"],
  ["WDC", "Western Digital"], ["STX", "Seagate Technology"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Communication Services
const US_COMM: Seed[] = [
  ["AMZN", "Amazon"], ["TSLA", "Tesla"], ["NFLX", "Netflix"], ["DIS", "Walt Disney"], ["CMCSA", "Comcast"],
  ["T", "AT&T"], ["VZ", "Verizon"], ["TMUS", "T-Mobile US"], ["CHTR", "Charter Communications"], ["EA", "Electronic Arts"],
  ["TTWO", "Take-Two Interactive"], ["LYV", "Live Nation"], ["OMC", "Omnicom Group"], 
  ["MTCH", "Match Group"], ["NWSA", "News Corp A"], ["NWS", "News Corp B"], ["FOXA", "Fox Corp A"], ["FOX", "Fox Corp B"],
  ["PSKY", "Paramount Skydance"], ["WBD", "Warner Bros Discovery"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Consumer Discretionary
const US_CONSUMER_DISC: Seed[] = [
  ["HD", "Home Depot"], ["MCD", "McDonald's"], ["LOW", "Lowe's"], ["TJX", "TJX Companies"], ["BKNG", "Booking Holdings"],
  ["SBUX", "Starbucks"], ["NKE", "Nike"], ["ABNB", "Airbnb"], ["CMG", "Chipotle"], ["ORLY", "O'Reilly Auto"],
  ["AZO", "AutoZone"], ["MAR", "Marriott Intl"], ["HLT", "Hilton Worldwide"], ["ROST", "Ross Stores"], ["DHI", "D.R. Horton"],
  ["LEN", "Lennar"], ["GM", "General Motors"], ["F", "Ford Motor"], ["YUM", "Yum! Brands"], ["DRI", "Darden Restaurants"],
  ["EXPE", "Expedia Group"], ["POOL", "Pool Corp"], ["BBY", "Best Buy"], ["TSCO", "Tractor Supply"], ["DPZ", "Domino's Pizza"],
  ["DECK", "Deckers Outdoor"], ["RCL", "Royal Caribbean"], ["CCL", "Carnival Corp"], ["GPC", "Genuine Parts"],
  ["LVS", "Las Vegas Sands"], ["WYNN", "Wynn Resorts"], ["MGM", "MGM Resorts"], ["ULTA", "Ulta Beauty"],
  ["PHM", "PulteGroup"], ["NVR", "NVR Inc"], ["TPR", "Tapestry"], ["GRMN", "Garmin"], ["APTV", "Aptiv"],
  ["BWA", "BorgWarner"], ["CZR", "Caesars Entertainment"], ["ETSY", "Etsy"], ["HAS", "Hasbro"],
  ["KMX", "CarMax"], ["LKQ", "LKQ Corp"], ["MHK", "Mohawk Industries"], ["RL", "Ralph Lauren"],
  ["WHR", "Whirlpool"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Consumer Staples
const US_CONSUMER_STAPLES: Seed[] = [
  ["PG", "Procter & Gamble"], ["COST", "Costco"], ["WMT", "Walmart"], ["KO", "Coca-Cola"], ["PEP", "PepsiCo"],
  ["PM", "Philip Morris"], ["MO", "Altria Group"], ["MDLZ", "Mondelez"], ["CL", "Colgate-Palmolive"], ["STZ", "Constellation Brands"],
  ["KHC", "Kraft Heinz"], ["GIS", "General Mills"], ["HSY", "Hershey"], ["SJM", "J.M. Smucker"],
  ["KMB", "Kimberly-Clark"], ["ADM", "Archer-Daniels-Midland"], ["SYY", "Sysco"], ["KR", "Kroger"], ["MNST", "Monster Beverage"],
  ["EL", "Estee Lauder"], ["CHD", "Church & Dwight"], ["MKC", "McCormick"], ["CAG", "Conagra Brands"], ["TSN", "Tyson Foods"],
  ["BG", "Bunge Global"], ["CPB", "Campbell Soup"], ["TAP", "Molson Coors"], ["HRL", "Hormel Foods"],
  ["CLX", "Clorox"], ["LW", "Lamb Weston"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Healthcare
const US_HEALTHCARE: Seed[] = [
  ["LLY", "Eli Lilly"], ["UNH", "UnitedHealth"], ["JNJ", "Johnson & Johnson"], ["ABBV", "AbbVie"], ["MRK", "Merck"],
  ["TMO", "Thermo Fisher"], ["ABT", "Abbott Labs"], ["DHR", "Danaher"], ["PFE", "Pfizer"], ["BMY", "Bristol-Myers Squibb"],
  ["AMGN", "Amgen"], ["ISRG", "Intuitive Surgical"], ["GILD", "Gilead Sciences"], ["VRTX", "Vertex Pharmaceuticals"],
  ["MDT", "Medtronic"], ["SYK", "Stryker"], ["CI", "Cigna Group"], ["ELV", "Elevance Health"], ["REGN", "Regeneron"],
  ["BDX", "Becton Dickinson"], ["BSX", "Boston Scientific"], ["ZTS", "Zoetis"], ["HCA", "HCA Healthcare"],
  ["EW", "Edwards Lifesciences"], ["MCK", "McKesson"], ["IDXX", "IDEXX Labs"], ["A", "Agilent Technologies"],
  ["IQV", "IQVIA"], ["COR", "Cencora"], ["MTD", "Mettler-Toledo"], ["RMD", "ResMed"], ["DXCM", "DexCom"],
  ["GEHC", "GE HealthCare"], ["HOLX", "Hologic"], ["ALGN", "Align Technology"], ["WAT", "Waters Corp"],
  ["BIIB", "Biogen"], ["ILMN", "Illumina"], ["MRNA", "Moderna"], ["PODD", "Insulet"], ["TECH", "Bio-Techne"],
  ["HSIC", "Henry Schein"], ["VTRS", "Viatris"], ["CNC", "Centene"], ["MOH", "Molina Healthcare"],
  ["HUM", "Humana"], ["CAH", "Cardinal Health"], ["BAX", "Baxter Intl"], ["XRAY", "Dentsply Sirona"],
  ["DGX", "Quest Diagnostics"], ["LH", "Labcorp"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Financials
const US_FINANCIALS: Seed[] = [
  ["BRK-B", "Berkshire Hathaway"], ["JPM", "JPMorgan Chase"], ["V", "Visa"], ["MA", "Mastercard"],
  ["BAC", "Bank of America"], ["WFC", "Wells Fargo"], ["GS", "Goldman Sachs"], ["MS", "Morgan Stanley"],
  ["SPGI", "S&P Global"], ["BLK", "BlackRock"], ["AXP", "American Express"], ["C", "Citigroup"],
  ["SCHW", "Charles Schwab"], ["CB", "Chubb"], ["PGR", "Progressive"], ["MMC", "Marsh & McLennan"],
  ["AON", "Aon"], ["CME", "CME Group"], ["ICE", "Intercontinental Exchange"], ["MCO", "Moody's"],
  ["USB", "US Bancorp"], ["PNC", "PNC Financial"], ["TFC", "Truist Financial"], ["AIG", "AIG"],
  ["AFL", "Aflac"], ["MET", "MetLife"], ["PRU", "Prudential Financial"], ["ALL", "Allstate"],
  ["TRV", "Travelers"], ["AJG", "Arthur J Gallagher"], ["BRO", "Brown & Brown"], ["MSCI", "MSCI"],
  ["NDAQ", "Nasdaq Inc"], ["FIS", "Fidelity National"], ["COF", "Capital One"], 
  ["FISV", "Fiserv"], ["PYPL", "PayPal"], ["COIN", "Coinbase"], ["FITB", "Fifth Third Bancorp"],
  ["MTB", "M&T Bank"], ["KEY", "KeyCorp"], ["HBAN", "Huntington Bancshares"], ["CFG", "Citizens Financial"],
  ["RF", "Regions Financial"], ["STT", "State Street"], ["NTRS", "Northern Trust"], ["CINF", "Cincinnati Financial"],
  ["L", "Loews"], ["RJF", "Raymond James"], ["ERIE", "Erie Indemnity"], ["WRB", "W.R. Berkley"],
  ["EG", "Everest Group"], ["BEN", "Franklin Resources"], ["IVZ", "Invesco"], ["TROW", "T. Rowe Price"],
  ["GL", "Globe Life"], ["MKTX", "MarketAxess"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Industrials
const US_INDUSTRIALS: Seed[] = [
  ["GE", "GE Aerospace"], ["CAT", "Caterpillar"], ["HON", "Honeywell"], ["UNP", "Union Pacific"], ["RTX", "RTX Corp"],
  ["BA", "Boeing"], ["DE", "Deere & Co"], ["LMT", "Lockheed Martin"], ["UPS", "UPS"], ["ADP", "ADP"],
  ["ETN", "Eaton"], ["WM", "Waste Management"], ["ITW", "Illinois Tool Works"], ["EMR", "Emerson Electric"],
  ["GD", "General Dynamics"], ["NOC", "Northrop Grumman"], ["PH", "Parker-Hannifin"], ["CTAS", "Cintas"],
  ["TT", "Trane Technologies"], ["CSX", "CSX Corp"], ["NSC", "Norfolk Southern"], ["FAST", "Fastenal"],
  ["ODFL", "Old Dominion Freight"], ["CARR", "Carrier Global"], ["VRSK", "Verisk Analytics"],
  ["CPRT", "Copart"], ["AME", "AMETEK"], ["PAYX", "Paychex"], ["RSG", "Republic Services"],
  ["GWW", "W.W. Grainger"], ["CMI", "Cummins"], ["JCI", "Johnson Controls"], ["OTIS", "Otis Worldwide"],
  ["ROK", "Rockwell Automation"], ["DOV", "Dover"], ["AXON", "Axon Enterprise"], ["HWM", "Howmet Aerospace"],
  ["FTV", "Fortive"], ["XYL", "Xylem"], ["WAB", "Westinghouse Air Brake"], ["IR", "Ingersoll Rand"],
  ["EFX", "Equifax"], ["IEX", "IDEX Corp"], ["HUBB", "Hubbell"], ["NDSN", "Nordson"],
  ["SNA", "Snap-on"], ["LHX", "L3Harris Technologies"], ["TDG", "TransDigm"], ["HEI", "HEICO"],
  ["PWR", "Quanta Services"], ["J", "Jacobs Solutions"], ["LDOS", "Leidos Holdings"],
  ["DAL", "Delta Air Lines"], ["UAL", "United Airlines"], ["LUV", "Southwest Airlines"],
  ["UBER", "Uber Technologies"], ["LYFT", "Lyft"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Energy
const US_ENERGY: Seed[] = [
  ["XOM", "Exxon Mobil"], ["CVX", "Chevron"], ["COP", "ConocoPhillips"], ["SLB", "Schlumberger"],
  ["EOG", "EOG Resources"], ["MPC", "Marathon Petroleum"], ["PSX", "Phillips 66"],
  ["VLO", "Valero Energy"], ["WMB", "Williams Companies"], ["OKE", "ONEOK"], ["KMI", "Kinder Morgan"],
  ["BKR", "Baker Hughes"], ["HAL", "Halliburton"], ["FANG", "Diamondback Energy"],
  ["DVN", "Devon Energy"], ["TRGP", "Targa Resources"], ["CTRA", "Coterra Energy"], ["OXY", "Occidental Petroleum"],
  ["EQT", "EQT Corp"], ["APA", "APA Corp"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Utilities
const US_UTILITIES: Seed[] = [
  ["NEE", "NextEra Energy"], ["SO", "Southern Co"], ["DUK", "Duke Energy"], ["CEG", "Constellation Energy"],
  ["SRE", "Sempra"], ["AEP", "American Electric Power"], ["D", "Dominion Energy"], ["PCG", "PG&E Corp"],
  ["EXC", "Exelon"], ["XEL", "Xcel Energy"], ["ED", "Consolidated Edison"], ["EIX", "Edison Intl"],
  ["WEC", "WEC Energy"], ["AWK", "American Water Works"], ["DTE", "DTE Energy"], ["AEE", "Ameren"],
  ["ETR", "Entergy"], ["PPL", "PPL Corp"], ["FE", "FirstEnergy"], ["ES", "Eversource Energy"],
  ["CMS", "CMS Energy"], ["CNP", "CenterPoint Energy"], ["ATO", "Atmos Energy"], ["LNT", "Alliant Energy"],
  ["NI", "NiSource"], ["EVRG", "Evergy"], ["PNW", "Pinnacle West Capital"],
  ["VST", "Vistra Corp"], ["NRG", "NRG Energy"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Real Estate
const US_REALESTATE: Seed[] = [
  ["PLD", "Prologis"], ["AMT", "American Tower"], ["CCI", "Crown Castle"], ["EQIX", "Equinix"],
  ["PSA", "Public Storage"], ["WELL", "Welltower"], ["DLR", "Digital Realty"], ["O", "Realty Income"],
  ["SPG", "Simon Property Group"], ["VICI", "VICI Properties"], ["IRM", "Iron Mountain"],
  ["AVB", "AvalonBay"], ["EQR", "Equity Residential"], ["ARE", "Alexandria Real Estate"],
  ["MAA", "Mid-America Apartment"], ["ESS", "Essex Property"], ["UDR", "UDR Inc"],
  ["KIM", "Kimco Realty"], ["REG", "Regency Centers"], ["HST", "Host Hotels"],
  ["BXP", "BXP Inc"], ["CPT", "Camden Property"], ["SBAC", "SBA Communications"],
  ["INVH", "Invitation Homes"], ["EXR", "Extra Space Storage"],
].map(([s, n]) => [s, n, "stock", "reit"] as Seed);

// Materials
const US_MATERIALS: Seed[] = [
  ["LIN", "Linde"], ["APD", "Air Products"], ["SHW", "Sherwin-Williams"], ["FCX", "Freeport-McMoRan"],
  ["ECL", "Ecolab"], ["NEM", "Newmont"], ["NUE", "Nucor"], ["VMC", "Vulcan Materials"],
  ["MLM", "Martin Marietta"], ["DOW", "Dow Inc"], ["DD", "DuPont"], ["PPG", "PPG Industries"],
  ["CTVA", "Corteva"], ["CE", "Celanese"], ["EMN", "Eastman Chemical"], ["ALB", "Albemarle"],
  ["CF", "CF Industries"], ["IP", "International Paper"], ["PKG", "Packaging Corp"], ["AVY", "Avery Dennison"],
  ["BALL", "Ball Corp"], ["IFF", "IFF"], ["FMC", "FMC Corp"], ["STLD", "Steel Dynamics"],
  ["MOS", "Mosaic Co"], ["AMCR", "Amcor"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Additional S&P 500 / NASDAQ-100 stocks not in the above sectors
const US_OTHER: Seed[] = [
  // Data / Analytics / Info Services
  ["VRSN", "VeriSign"], ["MCHP", "Microchip Technology"], ["LULU", "Lululemon"],
  ["MNDY", "Monday.com"], ["DDOG", "Datadog"], ["ZS", "Zscaler"], ["TEAM", "Atlassian"],
  ["WDAY", "Workday"], ["SNOW", "Snowflake"], ["VEEV", "Veeva Systems"],
  ["TTD", "The Trade Desk"], ["DASH", "DoorDash"], ["RIVN", "Rivian Automotive"],
  ["LCID", "Lucid Group"], ["CPNG", "Coupang"], ["GRAB", "Grab Holdings"],
  ["ARM", "Arm Holdings"], ["PLTR", "Palantir Technologies"],
  // NASDAQ-100 additions
  ["AEP", "American Electric Power"], ["CSGP", "CoStar Group"], ["DLTR", "Dollar Tree"],
  ["PCAR", "PACCAR"], ["BKR", "Baker Hughes"], ["VRSK", "Verisk Analytics"],
  ["KDP", "Keurig Dr Pepper"], ["ODFL", "Old Dominion Freight"], ["GEHC", "GE HealthCare"],
  ["CCEP", "Coca-Cola Europacific"],
  // Remaining S&P 500 not covered above
  ["ACGL", "Arch Capital"], ["AES", "AES Corp"], ["AOS", "A.O. Smith"], ["APTV", "Aptiv"],
  ["BIO", "Bio-Rad Labs"], ["BR", "Broadridge Financial"], ["BWA", "BorgWarner"],
  ["CBOE", "Cboe Global Markets"], ["CF", "CF Industries"], ["CG", "Carlyle Group"],
  ["DAY", "Dayforce"], ["DVA", "DaVita"], ["EMBC", "Embecta"],
  ["EVRG", "Evergy"], ["EXPD", "Expeditors Intl"], ["FDS", "FactSet"],
  ["GNRC", "Generac"], ["GPC", "Genuine Parts"], ["HOLX", "Hologic"],
  ["HSIC", "Henry Schein"], ["JBHT", "J.B. Hunt Transport"],
  ["KMX", "CarMax"], ["LKQ", "LKQ Corp"],
  ["NCLH", "Norwegian Cruise Line"], ["PAYC", "Paycom"],
  ["RVTY", "Revvity"], ["SEDG", "SolarEdge Technologies"],
  ["SOLV", "Solventum"], ["STE", "STERIS"], ["SWK", "Stanley Black & Decker"],
  ["TDY", "Teledyne Technologies"], ["TPL", "Texas Pacific Land"],
  ["TXT", "Textron"], ["VLTO", "Veralto"], 
  ["WY", "Weyerhaeuser"], ["ZBH", "Zimmer Biomet"],
  ["TRGP", "Targa Resources"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// ─── TASE (Tel Aviv) — TA-35 + Major Israeli Stocks ────────────────────────
const IL_STOCKS: Seed[] = [
  ["LUMI.TA", "Bank Leumi"], ["POLI.TA", "Bank Hapoalim"], ["DSCT.TA", "Discount Bank"], ["MZTF.TA", "Mizrahi Tefahot"],
  ["FIBI.TA", "First Intl Bank"], ["TEVA.TA", "Teva Pharmaceutical"], ["NICE.TA", "NICE Systems"], ["ESLT.TA", "Elbit Systems"],
  ["ICL.TA", "ICL Group"], ["BEZQ.TA", "Bezeq"], ["CEL.TA", "Cellcom Israel"], ["PTNR.TA", "Partner Communications"],
  ["NVMI.TA", "Nova"], ["TSEM.TA", "Tower Semiconductor"], ["CAMT.TA", "Camtek"], ["ORA.TA", "Ormat Technologies"],
  ["AZRG.TA", "Azrieli Group"], ["MLSR.TA", "Melisron"], ["AMOT.TA", "Amot Investments"], ["ALHE.TA", "Alony Hetz Properties"],
  ["BIG.TA", "Big Shopping Centers"], ["MVNE.TA", "Mivne Real Estate"], ["GCT.TA", "G City"],
  ["PHOE.TA", "Phoenix Financial"], ["HARL.TA", "Harel Insurance"], ["MGDL.TA", "Migdal Insurance"], ["CLIS.TA", "Clal Insurance"], ["MMHD.TA", "Menora Mivtachim"],
  ["DLEKG.TA", "Delek Group"], ["NVPT.TA", "Navitas Petroleum"], ["NWMD.TA", "NewMed Energy"], ["ORL.TA", "Bazan Oil Refineries"], ["ILCO.TA", "Israel Corporation"],
  ["ENLT.TA", "Enlight Renewable Energy"], ["ENRG.TA", "Energix"], ["SPEN.TA", "Shapir Engineering"], ["SKBN.TA", "Shikun & Binui"], ["ELTR.TA", "Electra"],
  ["STRS.TA", "Strauss Group"], ["SAE.TA", "Shufersal"], ["RMLI.TA", "Rami Levy"], ["MAXO.TA", "Max Stock"], ["FTAL.TA", "Fattal Holdings"],
  ["MTRX.TA", "Matrix IT"], ["HLAN.TA", "Hilan"], ["ONE.TA", "One Software Technologies"], ["FORTY.TA", "Formula Systems"], ["TASE.TA", "Tel Aviv Stock Exchange"], ["IBI.TA", "IBI Investment House"],
].map(([s, n]) => [s, n, "stock", s === "AZRG.TA" || s === "MLSR.TA" || s === "AMOT.TA" || s === "ALHE.TA" || s === "BIG.TA" || s === "MVNE.TA" || s === "GCT.TA" ? "reit" : "equity"] as Seed);

/** Seeded by earlier versions but delisted, merged, renamed or never a real ticker: switched off on start-up. */
const RETIRED = [
  "DARDEN", "PXD", "HES", "MRO", "SPLK", "ANSS", "JNPR", "DFS", "WRK", "WBA", "PARA", "IPG", "K", "RE", "FI",
  "BSEN.TA", "DEL1.TA", "GZIT.TA", "IGLD.TA", "ILDC.TA", "ISCD.TA", "LAHAV.TA", "NXTG.TA", "OPAL.TA", "PRTC.TA", "RLCO.TA", "SHPG.TA", "MELISRON.TA", "MISH.TA", "WLFD.TA",
];

// ─── Merge all US stocks, deduplicating by symbol ──────────────────────────
const _allUsRaw: Seed[] = [
  ...US_TECH, ...US_COMM, ...US_CONSUMER_DISC, ...US_CONSUMER_STAPLES,
  ...US_HEALTHCARE, ...US_FINANCIALS, ...US_INDUSTRIALS, ...US_ENERGY,
  ...US_UTILITIES, ...US_REALESTATE, ...US_MATERIALS, ...US_OTHER,
];
const _seenUs = new Set<string>();
const US_STOCKS: Seed[] = [];
for (const s of _allUsRaw) {
  if (!_seenUs.has(s[0])) { _seenUs.add(s[0]); US_STOCKS.push(s); }
}

const SECTOR_OF: Record<string, string> = {};
const tag = (list: Seed[], sector: string) => { for (const [s] of list) SECTOR_OF[s] ??= sector; };
for (const s of ["AMZN", "TSLA"]) SECTOR_OF[s] = "Consumer";
for (const s of ["LULU", "DASH", "RIVN", "LCID", "CPNG", "DLTR", "KDP", "CCEP", "NCLH"]) SECTOR_OF[s] = "Consumer";
for (const s of ["BIO", "DVA", "EMBC", "RVTY", "SOLV", "STE", "ZBH", "VEEV"]) SECTOR_OF[s] = "Healthcare";
for (const s of ["ACGL", "CBOE", "CG", "FDS"]) SECTOR_OF[s] = "Financials";
for (const s of ["PCAR", "AOS", "BR", "EXPD", "GNRC", "JBHT", "SWK", "TDY", "TXT", "VLTO"]) SECTOR_OF[s] = "Industrials";
for (const s of ["CSGP", "WY"]) SECTOR_OF[s] = "Real Estate";
SECTOR_OF.AES = "Utilities"; SECTOR_OF.TPL = "Energy";
tag(US_TECH, "Technology"); tag(US_COMM, "Communication"); tag(US_CONSUMER_DISC, "Consumer"); tag(US_CONSUMER_STAPLES, "Consumer");
tag(US_HEALTHCARE, "Healthcare"); tag(US_FINANCIALS, "Financials"); tag(US_INDUSTRIALS, "Industrials"); tag(US_ENERGY, "Energy");
tag(US_UTILITIES, "Utilities"); tag(US_REALESTATE, "Real Estate"); tag(US_MATERIALS, "Materials"); tag(US_OTHER, "Technology");
const IL_SECTORS: Record<string, string[]> = {
  Financials: ["LUMI", "POLI", "DSCT", "MZTF", "FIBI", "PHOE", "HARL", "MGDL", "CLIS", "MMHD", "TASE", "IBI"], Healthcare: ["TEVA"],
  Technology: ["NICE", "NVMI", "TSEM", "CAMT", "MTRX", "HLAN", "ONE", "FORTY"], Industrials: ["ESLT", "SPEN", "SKBN", "ELTR"], Materials: ["ICL", "ILCO"],
  Communication: ["BEZQ", "CEL", "PTNR"], Utilities: ["ORA", "ENLT", "ENRG"], Energy: ["DLEKG", "NVPT", "NWMD", "ORL"],
  "Real Estate": ["AZRG", "MLSR", "AMOT", "ALHE", "BIG", "MVNE", "GCT"], Consumer: ["STRS", "SAE", "RMLI", "MAXO", "FTAL"],
};
for (const [sec, list] of Object.entries(IL_SECTORS)) for (const s of list) SECTOR_OF[`${s}.TA`] = sec;
const ETF_SECTORS: Record<string, string> = { XLK: "Technology", XLF: "Financials", XLE: "Energy", XLV: "Healthcare", VNQ: "Real Estate" };

/** Sector for display and diversification checks. Broad funds are reported as what they hold. */
export function sectorOf(a: Pick<Asset, "symbol" | "kind" | "asset_class">): string {
  if (a.kind === "etf") return ETF_SECTORS[a.symbol] ?? ({ equity: "Broad equity", bond: "Bonds", gold: "Gold", commodity: "Commodities", reit: "Real Estate" } as const)[a.asset_class];
  return OFFICIAL[a.symbol] ?? SECTOR_OF[a.symbol] ?? "Other";
}
/** Sectors as the index lists give them, loaded with the members. */
const OFFICIAL: Record<string, string> = {};
export async function loadSectors(): Promise<void> {
  for (const r of await q<{ symbol: string; sector: string }>(`SELECT symbol, sector FROM assets WHERE sector IS NOT NULL`)) OFFICIAL[r.symbol] = r.sector;
}

/**
 * Commodity funds shown in Market but never picked. Most hold futures, and rolling those from month to month can lose
 * money even when the commodity itself does not, so each is shown next to its commodity.
 */
export const VIEW_FUNDS: { symbol: string; name: string; future: string }[] = [
  { symbol: "SLV", name: "Silver", future: "SI=F" }, { symbol: "CPER", name: "Copper", future: "HG=F" }, { symbol: "USO", name: "Oil (WTI)", future: "CL=F" }, { symbol: "BNO", name: "Oil (Brent)", future: "BZ=F" },
  { symbol: "UNG", name: "Natural Gas", future: "NG=F" }, { symbol: "WEAT", name: "Wheat", future: "ZW=F" }, { symbol: "DBA", name: "Agriculture", future: "" }, { symbol: "PDBC", name: "Commodities, no K-1", future: "" },
];
/** Series that are shown but cannot be bought: indexes, the dollar and the commodities themselves. */
export const SERIES: { symbol: string; name: string; group: "index" | "rate" | "commodity"; members?: string }[] = [
  { symbol: "^GSPC", name: "S&P 500", group: "index", members: "sp500" }, { symbol: "^NDX", name: "Nasdaq 100", group: "index", members: "ndx" }, { symbol: "TA35.TA", name: "Tel Aviv 35", group: "index", members: "il" }, { symbol: "^TA125.TA", name: "Tel Aviv 125", group: "index", members: "il" },
  { symbol: "^VIX", name: "VIX (fear)", group: "rate" }, { symbol: "USDILS=X", name: "Dollar in shekels", group: "rate" },
  { symbol: "GC=F", name: "Gold", group: "commodity" }, { symbol: "CL=F", name: "Oil (WTI)", group: "commodity" }, { symbol: "SI=F", name: "Silver", group: "commodity" }, { symbol: "HG=F", name: "Copper", group: "commodity" }, { symbol: "BZ=F", name: "Oil (Brent)", group: "commodity" }, { symbol: "NG=F", name: "Natural Gas", group: "commodity" }, { symbol: "ZW=F", name: "Wheat", group: "commodity" },
];

export const DEFAULT_UNIVERSE: Asset[] = [
  ...US_ETFS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "US" as const, currency: "USD" as const, active: true })),
  ...US_STOCKS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "US" as const, currency: "USD" as const, active: true })),
  ...IL_STOCKS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "IL" as const, currency: "ILA" as const, active: true })),
];

/** FX series needed to express Tel-Aviv prices (quoted in agorot) in USD. */
/** Long index history used only to tell good market regimes from bad ones; it is never bought. */
export const INDEX_SYMBOL = "^GSPC";
export const FX_SYMBOL = "USDILS=X";

export async function seedUniverse(): Promise<void> {
  await q(
    `INSERT INTO assets(symbol,name,market,kind,asset_class,currency)
     SELECT symbol,name,market,kind,asset_class,currency FROM jsonb_to_recordset($1::jsonb)
       AS t(symbol text, name text, market text, kind text, asset_class text, currency text)
     ON CONFLICT(symbol) DO UPDATE SET name = EXCLUDED.name, asset_class = EXCLUDED.asset_class WHERE assets.market = 'IL'`,
    [JSON.stringify(DEFAULT_UNIVERSE)]);
  await q(`INSERT INTO assets (symbol, name, market, kind, asset_class, currency, active, role) SELECT symbol, name, 'US', 'etf', 'commodity', 'USD', FALSE, 'view' FROM jsonb_to_recordset($1::jsonb) AS t(symbol text, name text) ON CONFLICT (symbol) DO NOTHING`, [JSON.stringify(VIEW_FUNDS)]);
  await q(`UPDATE assets SET role = 'view' WHERE symbol = 'GOVT' AND NOT active AND role = 'pick'`);
  await loadSectors();
  // done once, so a symbol the investor adds back by hand stays on
  if (await getSetting("universe_cleanup", 0) < 1) {
    await q(`UPDATE assets SET active = FALSE WHERE symbol = ANY($1)`, [RETIRED]);
    await setSetting("universe_cleanup", 1);
  }
  if (await getSetting("universe_cleanup", 0) < 2) { // G City trades as GCT now
    await q(`UPDATE assets SET active = FALSE WHERE symbol = 'GZT.TA'`);
    await setSetting("universe_cleanup", 2);
  }
}

export async function listAssets(activeOnly = true): Promise<Asset[]> {
  return q<Asset>(`SELECT symbol,name,market,kind,asset_class,currency,active,role FROM assets ${activeOnly ? "WHERE active" : ""} ORDER BY kind, market DESC, symbol`);
}

export function normalizeSymbol(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9.\-^=]{0,14}$/.test(s) ? s : null;
}

export async function upsertAsset(a: Partial<Asset> & { symbol: string }): Promise<Asset> {
  const symbol = normalizeSymbol(a.symbol);
  if (!symbol) throw new Error("Invalid symbol");
  const il = symbol.endsWith(".TA");
  const rows = await q<Asset>(
    `INSERT INTO assets(symbol,name,market,kind,asset_class,currency,active) VALUES($1,$2,$3,$4,$5,$6,TRUE)
     ON CONFLICT(symbol) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind, asset_class=EXCLUDED.asset_class, active=TRUE, role='pick'
     RETURNING symbol,name,market,kind,asset_class,currency,active,role`,
    [symbol, a.name?.slice(0, 80) || symbol, il ? "IL" : "US", a.kind === "etf" ? "etf" : "stock",
      ["equity", "bond", "gold", "commodity", "reit"].includes(a.asset_class ?? "") ? a.asset_class : "equity", il ? "ILA" : "USD"],
  );
  return rows[0];
}

export async function deactivateAsset(symbol: string): Promise<void> {
  await q("UPDATE assets SET active=FALSE WHERE symbol=$1", [symbol]);
}
