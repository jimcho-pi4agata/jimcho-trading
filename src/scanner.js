const axios = require('axios');
const config = require('./config');

/**
 * Scans Polymarket for near-certain outcome markets
 * Looking for markets at 95%+ or 5%- probability
 */

async function getActiveMarkets() {
  try {
    const response = await axios.get(`${config.GAMMA_API_URL}/markets`, {
      params: {
        closed: false,
        limit: 100,
      }
    });
    return response.data;
  } catch (error) {
    console.error('Error fetching markets:', error.message);
    return [];
  }
}

async function getMarketDetails(conditionId) {
  try {
    const response = await axios.get(`${config.GAMMA_API_URL}/markets/${conditionId}`);
    return response.data;
  } catch (error) {
    console.error(`Error fetching market ${conditionId}:`, error.message);
    return null;
  }
}

function analyzeMarket(market) {
  // Extract price info - Polymarket returns these as JSON strings
  let outcomes = market.outcomes || [];
  let prices = market.outcomePrices || [];
  
  // Parse if they're strings
  if (typeof outcomes === 'string') outcomes = JSON.parse(outcomes);
  if (typeof prices === 'string') prices = JSON.parse(prices);
  
  if (outcomes.length !== 2 || prices.length !== 2) {
    return null; // Only handle binary markets
  }
  
  const yesPrice = parseFloat(prices[0]);
  const noPrice = parseFloat(prices[1]);
  
  // Check for near-certain outcomes
  // Parse token IDs for trading
  let tokenIds = market.clobTokenIds || [];
  if (typeof tokenIds === 'string') tokenIds = JSON.parse(tokenIds);
  
  const analysis = {
    id: market.id,
    conditionId: market.conditionId,
    question: market.question,
    yesPrice,
    noPrice,
    yesTokenId: tokenIds[0] || null,
    noTokenId: tokenIds[1] || null,
    volume: parseFloat(market.volume) || 0,
    liquidity: parseFloat(market.liquidity) || 0,
    endDate: market.endDate,
    recommendation: null,
    expectedReturn: 0,
    risk: 'unknown'
  };
  
  // YES is near certain (>= 95%)
  if (yesPrice >= config.MIN_PROBABILITY) {
    analysis.recommendation = 'BUY_YES';
    analysis.expectedReturn = ((1 - yesPrice) / yesPrice * 100).toFixed(2);
    analysis.risk = yesPrice >= 0.99 ? 'very_low' : yesPrice >= 0.97 ? 'low' : 'medium';
  }
  // NO is near certain (YES <= 5%)
  else if (yesPrice <= (1 - config.MIN_PROBABILITY)) {
    analysis.recommendation = 'BUY_NO';
    analysis.expectedReturn = ((1 - noPrice) / noPrice * 100).toFixed(2);
    analysis.risk = yesPrice <= 0.01 ? 'very_low' : yesPrice <= 0.03 ? 'low' : 'medium';
  }
  
  return analysis;
}

async function findOpportunities() {
  console.log('🔍 Scanning Polymarket for near-certain outcomes...\n');
  
  const markets = await getActiveMarkets();
  console.log(`Found ${markets.length} active markets\n`);
  
  const opportunities = [];
  
  for (const market of markets) {
    const analysis = analyzeMarket(market);
    if (analysis && analysis.recommendation) {
      opportunities.push(analysis);
    }
  }
  
  // Sort by expected return (descending)
  opportunities.sort((a, b) => parseFloat(b.expectedReturn) - parseFloat(a.expectedReturn));
  
  return opportunities;
}

function formatOpportunities(opportunities) {
  if (opportunities.length === 0) {
    return 'No near-certain opportunities found at this time.';
  }
  
  let output = `Found ${opportunities.length} opportunities:\n\n`;
  
  for (const opp of opportunities.slice(0, 10)) { // Top 10
    output += `📊 ${opp.question.slice(0, 60)}...\n`;
    output += `   Action: ${opp.recommendation}\n`;
    output += `   Price: YES @ $${opp.yesPrice.toFixed(3)} | NO @ $${opp.noPrice.toFixed(3)}\n`;
    output += `   Expected Return: ${opp.expectedReturn}%\n`;
    output += `   Risk Level: ${opp.risk}\n`;
    output += `   Volume: $${opp.volume.toLocaleString()}\n\n`;
  }
  
  return output;
}

module.exports = { findOpportunities, formatOpportunities, getActiveMarkets, analyzeMarket };

// Run directly
if (require.main === module) {
  findOpportunities().then(opps => {
    console.log(formatOpportunities(opps));
  });
}
