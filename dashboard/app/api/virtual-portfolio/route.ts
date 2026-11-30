import { NextResponse } from "next/server";
import { fetchAllQuotes } from "@/lib/market-data";
import {
  createPortfolio,
  addPosition,
  removePosition,
  updatePrices,
  calculatePortfolioMetrics,
  portfolioToAllocation,
  compareToRecommended,
  generateRebalanceOrders,
  deserializePortfolio,
  type VirtualPortfolio,
  type MarketRegion,
} from "@/lib/virtual-portfolio";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { action } = body;

    switch (action) {
      case "create": {
        const portfolio = createPortfolio(body.name ?? "My Portfolio");
        return NextResponse.json({ portfolio });
      }

      case "add": {
        const portfolio = deserializePortfolio(body.portfolio);
        const updated = addPosition(
          portfolio,
          body.ticker,
          body.shares,
          body.costBasis,
          body.name ?? body.ticker,
          (body.market ?? "US") as MarketRegion,
        );
        return NextResponse.json({ portfolio: updated });
      }

      case "remove": {
        const portfolio = deserializePortfolio(body.portfolio);
        const updated = removePosition(portfolio, body.ticker);
        return NextResponse.json({ portfolio: updated });
      }

      case "refresh": {
        const portfolio = deserializePortfolio(body.portfolio);
        const tickers = portfolio.positions.map((p) => p.ticker);
        if (tickers.length === 0) {
          return NextResponse.json({ portfolio });
        }
        const quotes = await fetchAllQuotes(tickers);
        const prices: Record<string, number> = {};
        for (const [t, q] of Object.entries(quotes)) prices[t] = q.price;
        const updated = updatePrices(portfolio, prices);
        const metrics = calculatePortfolioMetrics(updated);
        const allocation = portfolioToAllocation(updated);
        return NextResponse.json({ portfolio: updated, metrics, allocation, quotes });
      }

      case "rebalance": {
        const portfolio = deserializePortfolio(body.portfolio);
        const targetWeights: Record<string, number> = body.targetWeights ?? {};
        const tickers = [
          ...portfolio.positions.map((p) => p.ticker),
          ...Object.keys(targetWeights),
        ];
        const unique = [...new Set(tickers)];
        const quotes = await fetchAllQuotes(unique);
        const prices: Record<string, number> = {};
        for (const [t, q] of Object.entries(quotes)) prices[t] = q.price;
        const updated = updatePrices(portfolio, prices);
        const drift = compareToRecommended(updated, targetWeights);
        const orders = generateRebalanceOrders(updated, targetWeights, prices);
        return NextResponse.json({ portfolio: updated, drift, orders });
      }

      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }
  } catch (error) {
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}
