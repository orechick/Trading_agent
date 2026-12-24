import { describe, expect, it } from "vitest";
import { cleanNews, isNoise, sourceOf } from "../src/data/newsFilter.js";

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
