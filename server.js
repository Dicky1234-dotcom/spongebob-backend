import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import axios from 'axios';
import * as cheerio from 'cheerio';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// In-memory storage (would use Redis in production)
let testnetsCache = [];
let lastScrapeTime = null;

// Testnet scoring weights
const WEIGHTS = {
  automation: 0.4,
  profitability: 0.3,
  timing: 0.2,
  popularity: 0.1
};

// Curated fallback testnet list
const FALLBACK_TESTNETS = [
  {
    name: "zkSync Era Testnet",
    chain: "zkSync",
    network: "testnet",
    rpc: "https://testnet.era.zksync.dev",
    explorer: "https://goerli.explorer.zksync.io",
    tasks: ["faucet", "swap", "bridge"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Arbitrum Goerli",
    chain: "Arbitrum",
    network: "testnet",
    rpc: "https://goerli-rollup.arbitrum.io/rpc",
    explorer: "https://goerli.arbiscan.io",
    tasks: ["faucet", "swap", "nft_mint"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Optimism Goerli",
    chain: "Optimism",
    network: "testnet",
    rpc: "https://goerli.optimism.io",
    explorer: "https://goerli-optimism.etherscan.io",
    tasks: ["faucet", "bridge", "swap"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Base Goerli",
    chain: "Base",
    network: "testnet",
    rpc: "https://goerli.base.org",
    explorer: "https://goerli.basescan.org",
    tasks: ["faucet", "swap", "nft_mint"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Polygon zkEVM Testnet",
    chain: "Polygon zkEVM",
    network: "testnet",
    rpc: "https://rpc.public.zkevm-test.net",
    explorer: "https://testnet-zkevm.polygonscan.com",
    tasks: ["faucet", "swap", "bridge"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Scroll Sepolia",
    chain: "Scroll",
    network: "testnet",
    rpc: "https://sepolia-rpc.scroll.io",
    explorer: "https://sepolia.scrollscan.dev",
    tasks: ["faucet", "bridge", "swap"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Linea Goerli",
    chain: "Linea",
    network: "testnet",
    rpc: "https://rpc.goerli.linea.build",
    explorer: "https://goerli.lineascan.build",
    tasks: ["faucet", "bridge", "nft_mint"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Starknet Goerli",
    chain: "Starknet",
    network: "testnet",
    rpc: "https://starknet-goerli.infura.io/v3/",
    explorer: "https://testnet.starkscan.co",
    tasks: ["faucet", "swap", "custom"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Taiko Testnet",
    chain: "Taiko",
    network: "testnet",
    rpc: "https://rpc.test.taiko.xyz",
    explorer: "https://explorer.test.taiko.xyz",
    tasks: ["faucet", "bridge", "swap"],
    cost: 0,
    claimLive: false,
    source: "curated"
  },
  {
    name: "Manta Pacific Testnet",
    chain: "Manta",
    network: "testnet",
    rpc: "https://manta-testnet.calderachain.xyz/http",
    explorer: "https://manta-testnet.calderaexplorer.xyz",
    tasks: ["faucet", "swap", "nft_mint"],
    cost: 0,
    claimLive: false,
    source: "curated"
  }
];

// Scrape CryptoRank for testnets
async function scrapeCryptoRank() {
  try {
    console.log('Scraping CryptoRank...');
    const response = await axios.get('https://cryptorank.io/airdrops', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      timeout: 10000
    });
    
    const $ = cheerio.load(response.data);
    const testnets = [];
    
    $('.airdrop-card').each((i, elem) => {
      const name = $(elem).find('.airdrop-title').text().trim();
      const tags = $(elem).find('.tag').map((i, el) => $(el).text().trim().toLowerCase()).get();
      
      // Filter for testnet only
      if (tags.includes('testnet') || name.toLowerCase().includes('testnet')) {
        testnets.push({
          name: name,
          chain: extractChain(name),
          network: 'testnet',
          tasks: extractTasks($(elem).text()),
          cost: 0,
          source: 'cryptorank',
          claimLive: false,
          discovered: new Date().toISOString()
        });
      }
    });
    
    console.log(`CryptoRank: Found ${testnets.length} testnets`);
    return testnets;
  } catch (error) {
    console.error('CryptoRank scrape failed:', error.message);
    return [];
  }
}

// Scrape Twitter via Nitter
async function scrapeTwitter() {
  try {
    console.log('Scraping Twitter via Nitter...');
    const nitterInstances = [
      'https://nitter.net',
      'https://nitter.poast.org',
      'https://nitter.privacydev.net'
    ];
    
    const keywords = ['testnet', 'airdrop testnet', 'free testnet'];
    const testnets = [];
    
    for (const keyword of keywords) {
      try {
        const instance = nitterInstances[Math.floor(Math.random() * nitterInstances.length)];
        const response = await axios.get(`${instance}/search?f=tweets&q=${encodeURIComponent(keyword)}`, {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          },
          timeout: 8000
        });
        
        const $ = cheerio.load(response.data);
        
        $('.tweet-content').slice(0, 5).each((i, elem) => {
          const text = $(elem).text();
          if (text.toLowerCase().includes('testnet') && !text.toLowerCase().includes('pay')) {
            const name = extractProjectName(text);
            if (name) {
              testnets.push({
                name: name,
                chain: extractChain(text),
                network: 'testnet',
                tasks: extractTasks(text),
                cost: 0,
                source: 'twitter',
                claimLive: false,
                discovered: new Date().toISOString()
              });
            }
          }
        });
        
        await sleep(1000); // Rate limit
      } catch (err) {
        console.error(`Twitter scrape error for "${keyword}":`, err.message);
      }
    }
    
    console.log(`Twitter: Found ${testnets.length} testnets`);
    return testnets;
  } catch (error) {
    console.error('Twitter scrape failed:', error.message);
    return [];
  }
}

// Scrape Layer3
async function scrapeLayer3() {
  try {
    console.log('Scraping Layer3...');
    const response = await axios.get('https://layer3.xyz/quests', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      timeout: 10000
    });
    
    const $ = cheerio.load(response.data);
    const testnets = [];
    
    $('[data-testnet="true"]').each((i, elem) => {
      const name = $(elem).find('.quest-name').text().trim();
      testnets.push({
        name: name || 'Layer3 Quest',
        chain: extractChain($(elem).text()),
        network: 'testnet',
        tasks: ['custom'],
        cost: 0,
        source: 'layer3',
        claimLive: false,
        discovered: new Date().toISOString()
      });
    });
    
    console.log(`Layer3: Found ${testnets.length} testnets`);
    return testnets;
  } catch (error) {
    console.error('Layer3 scrape failed:', error.message);
    return [];
  }
}

// Scrape Galxe
async function scrapeGalxe() {
  try {
    console.log('Scraping Galxe...');
    const response = await axios.get('https://galxe.com/campaigns', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      },
      timeout: 10000
    });
    
    const $ = cheerio.load(response.data);
    const testnets = [];
    
    $('.campaign-card').each((i, elem) => {
      const name = $(elem).find('.campaign-title').text().trim();
      const tags = $(elem).find('.tag').map((i, el) => $(el).text().trim().toLowerCase()).get();
      
      if (tags.includes('testnet') || name.toLowerCase().includes('testnet')) {
        testnets.push({
          name: name,
          chain: extractChain(name),
          network: 'testnet',
          tasks: ['custom'],
          cost: 0,
          source: 'galxe',
          claimLive: false,
          discovered: new Date().toISOString()
        });
      }
    });
    
    console.log(`Galxe: Found ${testnets.length} testnets`);
    return testnets;
  } catch (error) {
    console.error('Galxe scrape failed:', error.message);
    return [];
  }
}

// Extract chain name from text
function extractChain(text) {
  const chains = [
    'ethereum', 'eth', 'polygon', 'arbitrum', 'optimism', 'base', 'zksync', 
    'scroll', 'linea', 'starknet', 'taiko', 'manta', 'blast', 'mode',
    'zora', 'solana', 'sol', 'aptos', 'sui', 'sei'
  ];
  
  const lowerText = text.toLowerCase();
  for (const chain of chains) {
    if (lowerText.includes(chain)) {
      return chain.charAt(0).toUpperCase() + chain.slice(1);
    }
  }
  return 'Unknown';
}

// Extract tasks from text
function extractTasks(text) {
  const tasks = [];
  const lowerText = text.toLowerCase();
  
  if (lowerText.includes('faucet') || lowerText.includes('claim')) tasks.push('faucet');
  if (lowerText.includes('swap') || lowerText.includes('trade')) tasks.push('swap');
  if (lowerText.includes('bridge')) tasks.push('bridge');
  if (lowerText.includes('nft') || lowerText.includes('mint')) tasks.push('nft_mint');
  if (lowerText.includes('stake') || lowerText.includes('staking')) tasks.push('stake');
  
  return tasks.length > 0 ? tasks : ['custom'];
}

// Extract project name from text
function extractProjectName(text) {
  const lines = text.split('\n');
  for (const line of lines) {
    if (line.length > 3 && line.length < 50 && /[A-Z]/.test(line)) {
      return line.trim();
    }
  }
  return null;
}

// Score testnet
function scoreTestnet(testnet) {
  let score = 0;
  
  // Automation score (40%)
  const automationScore = testnet.tasks.length >= 3 ? 10 : testnet.tasks.length * 3;
  score += automationScore * WEIGHTS.automation;
  
  // Profitability score (30%) - testnets are speculative, give baseline
  score += 7 * WEIGHTS.profitability;
  
  // Timing score (20%)
  const daysOld = testnet.discovered 
    ? Math.floor((Date.now() - new Date(testnet.discovered).getTime()) / (1000 * 60 * 60 * 24))
    : 0;
  const timingScore = Math.max(10 - daysOld, 1);
  score += timingScore * WEIGHTS.timing;
  
  // Popularity score (10%)
  const popularityScore = testnet.source === 'cryptorank' ? 10 : 
                          testnet.source === 'twitter' ? 8 :
                          testnet.source === 'layer3' ? 9 :
                          testnet.source === 'galxe' ? 9 : 5;
  score += popularityScore * WEIGHTS.popularity;
  
  return Math.round(score * 10) / 10;
}

// Scrape all sources
async function scrapeAllSources() {
  console.log('Starting testnet discovery...');
  
  const results = await Promise.allSettled([
    scrapeCryptoRank(),
    scrapeTwitter(),
    scrapeLayer3(),
    scrapeGalxe()
  ]);
  
  let allTestnets = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      allTestnets = allTestnets.concat(result.value);
    }
  });
  
  // Add fallback testnets
  allTestnets = allTestnets.concat(FALLBACK_TESTNETS);
  
  // Deduplicate
  const uniqueTestnets = Array.from(
    new Map(allTestnets.map(t => [t.name.toLowerCase(), t])).values()
  );
  
  // Score and sort
  uniqueTestnets.forEach(testnet => {
    testnet.score = scoreTestnet(testnet);
  });
  
  uniqueTestnets.sort((a, b) => b.score - a.score);
  
  testnetsCache = uniqueTestnets;
  lastScrapeTime = new Date().toISOString();
  
  console.log(`Discovery complete: ${uniqueTestnets.length} unique testnets`);
  return uniqueTestnets;
}

// Sleep helper
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// API Routes

app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'healthy',
    testnets: testnetsCache.length,
    lastScrape: lastScrapeTime
  });
});

app.get('/api/testnets', (req, res) => {
  res.json({
    testnets: testnetsCache,
    lastUpdate: lastScrapeTime,
    total: testnetsCache.length
  });
});

app.get('/api/testnets/new', (req, res) => {
  const { completed = '[]' } = req.query;
  
  try {
    const completedList = JSON.parse(completed);
    const newTestnets = testnetsCache.filter(
      t => !completedList.includes(t.name.toLowerCase())
    );
    
    res.json({
      testnets: newTestnets,
      total: newTestnets.length
    });
  } catch (error) {
    res.status(400).json({ error: 'Invalid completed list' });
  }
});

app.post('/api/check-eligibility', (req, res) => {
  const { wallets = [], testnet } = req.body;
  
  // Simulate eligibility check
  const eligible = wallets.map(wallet => ({
    address: wallet,
    eligible: Math.random() > 0.3,
    amount: Math.random() > 0.3 ? Math.floor(Math.random() * 10000) : 0
  }));
  
  const totalEligible = eligible.filter(e => e.eligible).length;
  const totalAmount = eligible.reduce((sum, e) => sum + e.amount, 0);
  
  res.json({
    testnet,
    eligible,
    totalEligible,
    totalAmount
  });
});

app.get('/api/claim-status/:testnet', (req, res) => {
  const { testnet } = req.params;
  
  // Simulate claim status
  const isLive = Math.random() > 0.7;
  
  res.json({
    testnet,
    claimLive: isLive,
    claimUrl: isLive ? `https://claim.example.com/${testnet}` : null,
    checked: new Date().toISOString()
  });
});

app.post('/api/scrape-now', async (req, res) => {
  try {
    await scrapeAllSources();
    res.json({ 
      success: true, 
      testnets: testnetsCache.length,
      lastScrape: lastScrapeTime
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Initial scrape on startup
scrapeAllSources();

// Schedule scraping every 6 hours
cron.schedule('0 */6 * * *', () => {
  console.log('Running scheduled testnet discovery...');
  scrapeAllSources();
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Backend running on port ${PORT}`);
  console.log(`📡 API available at http://localhost:${PORT}`);
});
