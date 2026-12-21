import { q } from "../db.js";

export interface Asset {
  symbol: string;
  name: string;
  market: "US" | "IL";
  kind: "etf" | "stock";
  asset_class: "equity" | "bond" | "gold" | "commodity" | "reit";
  currency: "USD" | "ILA";
  active: boolean;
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
  ["ANSS", "Ansys"], ["HPQ", "HP Inc"], ["HPE", "Hewlett Packard Enterprise"], ["TYL", "Tyler Technologies"], ["ZBRA", "Zebra Technologies"],
  ["TER", "Teradyne"], ["TRMB", "Trimble"], ["NTAP", "NetApp"], ["PTC", "PTC"], ["GEN", "Gen Digital"],
  ["KEYS", "Keysight Technologies"], ["FSLR", "First Solar"], ["ENPH", "Enphase Energy"], ["SMCI", "Super Micro Computer"],
  ["DELL", "Dell Technologies"], ["GDDY", "GoDaddy"], ["EPAM", "EPAM Systems"], ["JNPR", "Juniper Networks"],
  ["SWKS", "Skyworks Solutions"], ["AKAM", "Akamai Technologies"], ["FFIV", "F5 Networks"], ["QRVO", "Qorvo"],
  ["WDC", "Western Digital"], ["STX", "Seagate Technology"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Communication Services
const US_COMM: Seed[] = [
  ["AMZN", "Amazon"], ["TSLA", "Tesla"], ["NFLX", "Netflix"], ["DIS", "Walt Disney"], ["CMCSA", "Comcast"],
  ["T", "AT&T"], ["VZ", "Verizon"], ["TMUS", "T-Mobile US"], ["CHTR", "Charter Communications"], ["EA", "Electronic Arts"],
  ["TTWO", "Take-Two Interactive"], ["LYV", "Live Nation"], ["OMC", "Omnicom Group"], ["IPG", "Interpublic Group"],
  ["MTCH", "Match Group"], ["NWSA", "News Corp A"], ["NWS", "News Corp B"], ["FOXA", "Fox Corp A"], ["FOX", "Fox Corp B"],
  ["PARA", "Paramount Global"], ["WBD", "Warner Bros Discovery"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// Consumer Discretionary
const US_CONSUMER_DISC: Seed[] = [
  ["HD", "Home Depot"], ["MCD", "McDonald's"], ["LOW", "Lowe's"], ["TJX", "TJX Companies"], ["BKNG", "Booking Holdings"],
  ["SBUX", "Starbucks"], ["NKE", "Nike"], ["ABNB", "Airbnb"], ["CMG", "Chipotle"], ["ORLY", "O'Reilly Auto"],
  ["AZO", "AutoZone"], ["MAR", "Marriott Intl"], ["HLT", "Hilton Worldwide"], ["ROST", "Ross Stores"], ["DHI", "D.R. Horton"],
  ["LEN", "Lennar"], ["GM", "General Motors"], ["F", "Ford Motor"], ["YUM", "Yum! Brands"], ["DARDEN", "Darden Restaurants"],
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
  ["KHC", "Kraft Heinz"], ["GIS", "General Mills"], ["HSY", "Hershey"], ["K", "Kellanova"], ["SJM", "J.M. Smucker"],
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
  ["NDAQ", "Nasdaq Inc"], ["FIS", "Fidelity National"], ["COF", "Capital One"], ["DFS", "Discover Financial"],
  ["FI", "Fiserv"], ["PYPL", "PayPal"], ["COIN", "Coinbase"], ["FITB", "Fifth Third Bancorp"],
  ["MTB", "M&T Bank"], ["KEY", "KeyCorp"], ["HBAN", "Huntington Bancshares"], ["CFG", "Citizens Financial"],
  ["RF", "Regions Financial"], ["STT", "State Street"], ["NTRS", "Northern Trust"], ["CINF", "Cincinnati Financial"],
  ["L", "Loews"], ["RJF", "Raymond James"], ["ERIE", "Erie Indemnity"], ["WRB", "W.R. Berkley"],
  ["RE", "Everest Group"], ["BEN", "Franklin Resources"], ["IVZ", "Invesco"], ["TROW", "T. Rowe Price"],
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
  ["EOG", "EOG Resources"], ["MPC", "Marathon Petroleum"], ["PXD", "Pioneer Natural Resources"], ["PSX", "Phillips 66"],
  ["VLO", "Valero Energy"], ["WMB", "Williams Companies"], ["OKE", "ONEOK"], ["KMI", "Kinder Morgan"],
  ["HES", "Hess Corp"], ["BKR", "Baker Hughes"], ["HAL", "Halliburton"], ["FANG", "Diamondback Energy"],
  ["DVN", "Devon Energy"], ["TRGP", "Targa Resources"], ["CTRA", "Coterra Energy"], ["OXY", "Occidental Petroleum"],
  ["EQT", "EQT Corp"], ["MRO", "Marathon Oil"], ["APA", "APA Corp"],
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
  ["WDAY", "Workday"], ["SPLK", "Splunk"], ["SNOW", "Snowflake"], ["VEEV", "Veeva Systems"],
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
  ["TXT", "Textron"], ["VLTO", "Veralto"], ["WBA", "Walgreens Boots Alliance"],
  ["WRK", "WestRock"], ["WY", "Weyerhaeuser"], ["ZBH", "Zimmer Biomet"],
  ["TRGP", "Targa Resources"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

// ─── TASE (Tel Aviv) — TA-35 + Major Israeli Stocks ────────────────────────
const IL_STOCKS: Seed[] = [
  ["LUMI.TA", "Bank Leumi"], ["POLI.TA", "Bank Hapoalim"], ["TEVA.TA", "Teva Pharmaceutical"],
  ["NICE.TA", "NICE Systems"], ["ESLT.TA", "Elbit Systems"], ["ICL.TA", "ICL Group"],
  ["BEZQ.TA", "Bezeq"], ["DSCT.TA", "Discount Bank"], ["MZTF.TA", "Mizrahi Tefahot"],
  ["AZRG.TA", "Azrieli Group"], ["FIBI.TA", "First Intl Bank"], ["AMOT.TA", "Amot Investments"],
  ["BSEN.TA", "B Communications"], ["CEL.TA", "Cellcom Israel"], ["CLIS.TA", "Clal Insurance"],
  ["DEL1.TA", "Delek Group"], ["DLEKG.TA", "Delek Automotive"], ["ENLT.TA", "Enlight Renewable Energy"],
  ["FTAL.TA", "Fattal Holdings"], ["GZIT.TA", "Gazit-Globe"], ["HARL.TA", "Harel Insurance"],
  ["IBI.TA", "IBI Investment House"], ["IGLD.TA", "Israel Gold"], ["ILDC.TA", "Israel Land Development"],
  ["ISCD.TA", "Israel Corp"], ["LAHAV.TA", "Lahav Light Industries"], ["MTRX.TA", "Matrix IT"],
  ["MGDL.TA", "Migdal Insurance"], ["NXTG.TA", "NextGen Biomed"], ["ORA.TA", "Africa Israel Investments"],
  ["OPAL.TA", "Opal Luxury Time Pieces"], ["PRTC.TA", "Partner Communications"],
  ["PHOE.TA", "Phoenix Insurance"], ["RLCO.TA", "Rlco Industries"], ["SHPG.TA", "Shapir Engineering"],
  ["SKBN.TA", "Shikun & Binui"], ["SPEN.TA", "Span-Olda"], ["STRS.TA", "Strauss Group"],
  ["ORL.TA", "Oil Refineries"], ["ALHE.TA", "Alony Hetz Properties"],
  ["MELISRON.TA", "Melisron"], ["MISH.TA", "Mishorim Real Estate"],
  ["WLFD.TA", "Willi-Food"], ["MAXO.TA", "Max Stock"],
].map(([s, n]) => [s, n, "stock", "equity"] as Seed);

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

export const DEFAULT_UNIVERSE: Asset[] = [
  ...US_ETFS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "US" as const, currency: "USD" as const, active: true })),
  ...US_STOCKS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "US" as const, currency: "USD" as const, active: true })),
  ...IL_STOCKS.map(([symbol, name, kind, asset_class]) => ({ symbol, name, kind, asset_class, market: "IL" as const, currency: "ILA" as const, active: true })),
];

/** FX series needed to express Tel-Aviv prices (quoted in agorot) in USD. */
export const FX_SYMBOL = "USDILS=X";

export async function seedUniverse(): Promise<void> {
  for (const a of DEFAULT_UNIVERSE) {
    await q(
      `INSERT INTO assets(symbol,name,market,kind,asset_class,currency) VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(symbol) DO NOTHING`,
      [a.symbol, a.name, a.market, a.kind, a.asset_class, a.currency],
    );
  }
}

export async function listAssets(activeOnly = true): Promise<Asset[]> {
  return q<Asset>(`SELECT symbol,name,market,kind,asset_class,currency,active FROM assets ${activeOnly ? "WHERE active" : ""} ORDER BY kind, market DESC, symbol`);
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
     ON CONFLICT(symbol) DO UPDATE SET name=EXCLUDED.name, kind=EXCLUDED.kind, asset_class=EXCLUDED.asset_class, active=TRUE
     RETURNING symbol,name,market,kind,asset_class,currency,active`,
    [symbol, a.name?.slice(0, 80) || symbol, il ? "IL" : "US", a.kind === "etf" ? "etf" : "stock",
      ["equity", "bond", "gold", "commodity", "reit"].includes(a.asset_class ?? "") ? a.asset_class : "equity", il ? "ILA" : "USD"],
  );
  return rows[0];
}

export async function deactivateAsset(symbol: string): Promise<void> {
  await q("UPDATE assets SET active=FALSE WHERE symbol=$1", [symbol]);
}
