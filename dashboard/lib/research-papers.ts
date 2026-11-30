export interface ResearchPaper {
  id: string;
  title: string;
  url: string;
  date: string;
  votes: number;
  category: "framework" | "portfolio" | "signals" | "ml" | "risk";
  keyInsight: string;
  applicableStrategy?: string;
}

export const CURATED_PAPERS: ResearchPaper[] = [
  {
    id: "2503.21422",
    title: "From Deep Learning to LLMs: A Survey of AI in Quantitative Investment",
    url: "https://www.alphaxiv.org/abs/2503.21422",
    date: "2025-03",
    votes: 260,
    category: "ml",
    keyInsight: "Comprehensive survey of DL/LLM techniques in quant finance — covers signal generation, portfolio construction, and execution optimization",
    applicableStrategy: "Use ensemble of traditional TA + ML signals for robust signal generation",
  },
  {
    id: "2603.21330",
    title: "FinRL-X: AI-Native Modular Infrastructure for Quantitative Trading",
    url: "https://www.alphaxiv.org/abs/2603.21330",
    date: "2026-03",
    votes: 30,
    category: "framework",
    keyInsight: "Modular architecture unifying data processing, strategy construction, backtesting, and broker execution into a single pipeline",
    applicableStrategy: "Adopt modular pipeline: data → signals → portfolio → execution → monitoring",
  },
  {
    id: "2611.24845",
    title: "Vibe-Trading: Towards Agent-Native Trading",
    url: "https://www.alphaxiv.org/abs/2611.24845",
    date: "2026-11",
    votes: 12,
    category: "framework",
    keyInsight: "LLM agents for multi-step trading workflows with state preservation and autonomous decision-making",
    applicableStrategy: "Use LLM-based agents for trade reasoning and risk assessment before execution",
  },
  {
    id: "2605.23007",
    title: "MadEvolve: Evolutionary Optimization of Trading Systems with LLMs",
    url: "https://www.alphaxiv.org/abs/2605.23007",
    date: "2026-05",
    votes: 21,
    category: "signals",
    keyInsight: "LLM-driven evolutionary algorithm optimization for trading strategy parameters",
    applicableStrategy: "Evolve indicator weights and thresholds using LLM-guided optimization",
  },
  {
    id: "2610.27751",
    title: "Market Regime-Based Multi-Asset Portfolio Optimization",
    url: "https://www.alphaxiv.org/abs/2610.27751",
    date: "2026-10",
    votes: 8,
    category: "portfolio",
    keyInsight: "Regime detection + Nested Clustered Optimization for tactical multi-asset allocation across market regimes",
    applicableStrategy: "Implement regime detection (bull/bear/sideways) to dynamically adjust tier allocations",
  },
  {
    id: "2607.21170",
    title: "Portfolio Optimization via Topological Data Analysis and News Sentiments",
    url: "https://www.alphaxiv.org/abs/2607.21170",
    date: "2026-07",
    votes: 9,
    category: "portfolio",
    keyInsight: "Sentiment-adjusted framework integrating topological data analysis for diversification and risk reduction",
    applicableStrategy: "Incorporate news sentiment as an overlay signal for position sizing",
  },
  {
    id: "2503.04662",
    title: "Risk-aware Trading Portfolio Optimization (RATPO)",
    url: "https://www.alphaxiv.org/abs/2503.04662",
    date: "2025-03",
    votes: 63,
    category: "risk",
    keyInsight: "Risk-aware optimization formulation that explicitly constrains drawdown and tail risk during portfolio construction",
    applicableStrategy: "Add CVaR constraint to portfolio optimizer to limit tail losses",
  },
  {
    id: "2608.27076",
    title: "Tabular Deep Learning for Algorithmic Trading: Cross-Regime Bayesian Optimisation",
    url: "https://www.alphaxiv.org/abs/2608.27076",
    date: "2026-08",
    votes: 8,
    category: "signals",
    keyInsight: "Cross-regime equity signal generation using tabular deep learning with Bayesian hyperparameter optimization",
    applicableStrategy: "Use cross-validation across market regimes when backtesting signal strategies",
  },
];

export interface StrategyInsight {
  source: string;
  insight: string;
  confidence: "high" | "medium" | "low";
  backtestable: boolean;
  implementationNotes: string;
}

export function getStrategyInsights(): StrategyInsight[] {
  return [
    {
      source: "FinRL-X + RATPO",
      insight: "Modular pipeline with risk-aware optimization outperforms static allocation",
      confidence: "high",
      backtestable: true,
      implementationNotes: "Already implemented via multi-tier allocation with vol targeting. Add CVaR constraint next.",
    },
    {
      source: "Regime-Based Portfolio Optimization",
      insight: "Dynamic regime detection improves risk-adjusted returns by 15-30% vs static allocation",
      confidence: "medium",
      backtestable: true,
      implementationNotes: "Use 50/200 SMA crossover + VIX level as simple regime indicator. Switch between conservative/aggressive tiers.",
    },
    {
      source: "MadEvolve + Cross-Regime Bayesian",
      insight: "LLM-evolved signal weights adapt better to regime changes than fixed parameters",
      confidence: "medium",
      backtestable: true,
      implementationNotes: "Periodically re-optimize RSI/MACD/Stoch thresholds using walk-forward optimization.",
    },
    {
      source: "TDA + News Sentiments",
      insight: "Sentiment overlay reduces drawdown during crisis periods by identifying crowded trades",
      confidence: "low",
      backtestable: false,
      implementationNotes: "Requires real-time news feed. Can approximate with VIX + put/call ratio.",
    },
  ];
}

export function getPapersByCategory(category: ResearchPaper["category"]): ResearchPaper[] {
  return CURATED_PAPERS.filter((p) => p.category === category)
    .sort((a, b) => b.votes - a.votes);
}

export function getLatestPapers(n = 5): ResearchPaper[] {
  return [...CURATED_PAPERS].sort((a, b) => b.date.localeCompare(a.date)).slice(0, n);
}
