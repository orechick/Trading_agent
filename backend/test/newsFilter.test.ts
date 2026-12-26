import { describe, expect, it } from "vitest";
import { cleanNews, isNoise, sourceOf, isAbout, isQuotePage } from "../src/data/newsFilter.js";

describe("news filter", () => {
  it("drops abuse, adverts, trade calls and posts that say nothing", () => {
    for (const t of ["$MU Buy back my A$$.", "$AMD back to $100", "$SMCI what a useless dick slumping his way through life. I wish more for you", "This stock is total bullshit and everyone here knows it by now",
      "$DELL Share Price: $355.48 Contract Selected: Jan 15, 2027 $360 Calls Buy Zone: $17.76 – $21.95 Target Zone: $32.73",
      "Join our Discord for daily picks on the best growing technology companies today", "$A $B $C $D $E all of these companies are going to report good numbers next week"]) expect(isNoise(t, "stocktwits"), t).toBe(true);
  });
  it("keeps informative posts and publisher headlines", () => {
    expect(isNoise("$VTRS Viatris received FDA approval of KLADGLO, a non-opioid treatment for adults with acute pain", "stocktwits")).toBe(false);
    for (const t of ["Dell Technologies (DELL) is an Incredible Growth Stock - Nasdaq", "Netflix to offer discount plan with ads - Reuters", "Dick's Sporting Goods raises outlook - CNBC", "Assessing Micron after earnings - Barron's", "Scunthorpe steel plant saved - BBC"]) expect(isNoise(t, "news"), t).toBe(false);
  });
  it("names the publisher and removes repeats", () => {
    expect(sourceOf("Valero - best year - Barron's", "news")).toEqual({ title: "Valero - best year", publisher: "Barron's", kind: "News" });
    expect(cleanNews([{ title: "Same story - Barron's", source: "news" }, { title: "Same story - MSN", source: "news" }])).toHaveLength(1);
  });
});

describe("news about the right company", () => {
  const about = (title: string, symbol: string, name: string, market = "US") => isAbout(title, { symbol, name, market, kind: "stock" });
  it("keeps headlines that name the company or its ticker", () => {
    expect(about("Is General Motors Stock Paying You Enough For The Swings? - Trefis", "GM", "General Motors")).toBe(true);
    expect(about("HP Stock Is Up 7 Straight Days - 24/7 Wall St.", "HPQ", "HP Inc")).toBe(true);
    expect(about("GM Sees Stronger 2027 - Stocktwits", "GM", "General Motors")).toBe(true);
    expect(about("Phillips 66: Fairly Priced (NYSE:PSX) - Seeking Alpha", "PSX", "Phillips 66")).toBe(true);
    expect(about("Enlight Considers Series G Notes Offering - Globes", "ENLT.TA", "Enlight Renewable Energy", "IL")).toBe(true);
    expect(about("Matrix shares jump on Tel Aviv exchange - Globes", "MTRX.TA", "Matrix IT", "IL")).toBe(true);
    expect(about("Target Stock Falls After Earnings - CNBC", "TGT", "Target")).toBe(true);
  });
  it("drops the rest", () => {
    expect(about("Matrix Cellular wins contract in Mumbai - Mint", "MTRX.TA", "Matrix IT", "IL")).toBe(false);
    expect(about("Israeli shells hit UN warehouse in Gaza - marketscreener.com", "ILCO.TA", "Israel Corporation", "IL")).toBe(false);
    expect(about("Police search for target of attack - BBC", "TGT", "Target")).toBe(false);
    expect(about("American Tower Stock Is Up 10 Days in a Row - 24/7 Wall St.", "CCI", "Crown Castle")).toBe(false);
    expect(["Accenture plc (ACN) stock price, news, quote and history - Yahoo Finance", "Whirlpool Stock Price Forecast. Should You Buy WHR? - StockInvest.us", "LYFT Jan 2027 16.500 call (LYFT270108C00016500) - Yahoo"].map(isQuotePage)).toEqual([true, true, true]);
    expect(isQuotePage("Citi raises Micron price target after strong forecast - Reuters")).toBe(false);
  });
});
