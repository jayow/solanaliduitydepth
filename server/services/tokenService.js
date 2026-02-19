import { axiosInstance, JUPITER_API_KEY, TOKEN_LIST_CACHE_DURATION } from '../config.js';

// Cache for token list
let tokenListCache = null;
let tokenListCacheTime = null;

// Clear token cache (used by route handlers)
export function clearTokenCache() {
  tokenListCache = null;
  tokenListCacheTime = null;
}

// Fetch token list from Jupiter
export async function getTokenList() {
  const now = Date.now();
  if (tokenListCache && tokenListCacheTime && (now - tokenListCacheTime) < TOKEN_LIST_CACHE_DURATION) {
    return tokenListCache;
  }

  // Try multiple Jupiter token endpoints to get all available tokens
  // Order: Most comprehensive first, then fallbacks
  // NOTE: Jupiter's token list endpoints only include tokens that meet liquidity requirements
  // (at least $500 liquidity, <30% price impact). Tokens like JUP, USX, eUSX may be routable
  // but not in the official list, so we manually add them via importantTokens.
  // API plan (free vs paid) does NOT affect token list availability - only rate limits.
  // Jupiter's official token list endpoints (prioritize these)
  // These are the current working endpoints as of 2024
  // NOTE: datapi.jup.ag/v1/assets/search is a search API (returns limited results), not a list-all API
  // We prioritize endpoints that return comprehensive token lists
  const tokenEndpoints = [
    'https://token.jup.ag/all',                    // Jupiter's comprehensive token list (ALL tokens - primary source)
    'https://token.jup.ag/strict',                // Jupiter's strict token list (verified tokens only)
    // Data API - used by Jupiter frontend for search, but limited results
    'https://datapi.jup.ag/v1/assets/search?query=', // Jupiter's Data API (search - returns limited results)
    // Legacy/deprecated endpoints (kept as fallbacks but may not work)
    'https://tokens.jup.ag/all',                  // Alternative Jupiter endpoint
    'https://tokens.jup.ag/tokens_with_markets',  // All tradable tokens with markets
    'https://tokens.jup.ag/tokens?tags=verified', // Verified tokens only
    // Fallback to Solana official token list only if Jupiter endpoints fail
    'https://raw.githubusercontent.com/solana-labs/token-list/main/src/tokens/solana.tokenlist.json', // Solana official token list (fallback)
    'https://cdn.jsdelivr.net/gh/solana-labs/token-list@main/src/tokens/solana.tokenlist.json', // CDN version (fallback)
  ];

  let allTokens = [];
  const tokenMap = new Map(); // Use Map to deduplicate by address
  
  // Try all endpoints and combine results
  for (const endpoint of tokenEndpoints) {
    try {
      console.log(`🔍 Trying token endpoint: ${endpoint}`);
      const headers = {
        'Accept': 'application/json',
        'User-Agent': 'Solana-Liquidity-Depth/1.0'
      };
      
      // Add API key for Jupiter endpoints (if available)
      if ((endpoint.includes('jup.ag') || endpoint.includes('api.jup.ag')) && JUPITER_API_KEY) {
        headers['x-api-key'] = JUPITER_API_KEY;
      }
      
      const response = await axiosInstance.get(endpoint, {
        headers,
        timeout: 15000
      });
      
      let tokens = response.data;
      
      // Handle different response formats
      if (tokens && typeof tokens === 'object') {
        // Data API format: direct array (datapi.jup.ag/v1/assets/search returns array directly)
        if (Array.isArray(tokens)) {
          // Already an array - this is the format for datapi.jup.ag/v1/assets/search
          // Note: Data API search returns limited results (20 tokens), not comprehensive list
        }
        // Solana token list format: { tokens: [...] }
        else if (tokens.tokens && Array.isArray(tokens.tokens)) {
          tokens = tokens.tokens;
        }
        // Data API format: { assets: [...] }
        else if (tokens.assets && Array.isArray(tokens.assets)) {
          tokens = tokens.assets;
        }
        // Object with token addresses as keys (e.g., { "mint1": {...}, "mint2": {...} })
        else if (typeof tokens === 'object' && !Array.isArray(tokens)) {
          // Check if it's an object with token objects as values
          const firstValue = Object.values(tokens)[0];
          if (firstValue && (firstValue.address || firstValue.mintAddress || firstValue.mint || firstValue.id)) {
            tokens = Object.values(tokens);
          } else {
            // Might be a wrapper object, try common keys
            tokens = tokens.data || tokens.result || tokens.items || Object.values(tokens);
          }
        }
      }
      
      if (Array.isArray(tokens) && tokens.length > 0) {
        console.log(`✅ Loaded ${tokens.length} tokens from ${endpoint}`);
        
        // Add tokens to map (deduplicate by address)
        let addedCount = 0;
        for (const token of tokens) {
          // Handle different address field names across Jupiter endpoints
          // Data API uses 'id' field, other endpoints use 'address', 'mintAddress', or 'mint'
          const address = token.id || token.address || token.mintAddress || token.mint;
          if (address && typeof address === 'string' && address.length > 0 && address.length <= 44) {
            if (!tokenMap.has(address)) {
              // Normalize token structure - ensure 'address' field exists for consistency
              const normalizedToken = {
                ...token,
                address: address, // Always use 'address' as the primary field
                symbol: token.symbol || '',
                name: token.name || token.symbol || 'Unknown Token',
                decimals: token.decimals !== undefined ? token.decimals : (token.symbol === 'SOL' ? 9 : 6),
                logoURI: token.logoURI || token.logoUri || token.icon || token.image || null,
              };
              tokenMap.set(address, normalizedToken);
              addedCount++;
            }
          }
        }
        console.log(`   Added ${addedCount} new tokens (${tokenMap.size} total unique tokens)`);
        
        // Continue trying all endpoints to get maximum token coverage
        // Different endpoints may have different tokens, so combine them all
        // Don't stop early - Jupiter has multiple endpoints with different token sets
        // The 'all' endpoint might have different tokens than 'strict' or API endpoints
      } else {
        console.warn(`⚠️ Endpoint ${endpoint} returned empty or invalid data`);
      }
    } catch (error) {
      const errorMsg = error.response?.data?.error || error.message || 'Unknown error';
      const errorCode = error.code;
      const statusCode = error.response?.status;
      console.warn(`❌ Token endpoint ${endpoint} failed:`, {
        code: errorCode,
        status: statusCode,
        message: errorMsg,
        details: error.response?.data ? JSON.stringify(error.response.data).substring(0, 200) : 'No response data'
      });
      continue;
    }
  }
  
  // Convert map back to array
  let tokens = Array.from(tokenMap.values());

  if (!tokens || tokens.length === 0) {
    console.warn('⚠️ No tokens loaded from any endpoint, using fallback tokens');
    return getFallbackTokens();
  }
  
  console.log(`📊 Combined ${tokens.length} unique tokens from all sources`);
    
  // Normalize token structure - handle various token list formats
  // Create a standardized structure that works with all Jupiter endpoints
  tokens = tokens.map(token => {
    // Handle different address field names (Jupiter uses various formats)
    const address = token.address || token.mintAddress || token.mint || token.id;
    
    // Handle different symbol formats
    const symbol = token.symbol || '';
    
    // Handle different name formats
    const name = token.name || token.symbol || 'Unknown Token';
    
    // Get decimals (default to 6 for USDC-like tokens, 9 for SOL-like)
    let decimals = token.decimals;
    if (decimals === undefined || decimals === null) {
      // Try to infer from common tokens
      if (symbol === 'SOL' || address === 'So11111111111111111111111111111111111111112') {
        decimals = 9;
      } else {
        decimals = 6; // Default for most tokens
      }
    }
    
    // Standardized token structure
    // Keep all original fields for reference, but ensure standard fields exist
    return {
      address,           // Standardized: always 'address'
      symbol,            // Standardized: always 'symbol'
      name,              // Standardized: always 'name'
      decimals,          // Standardized: always 'decimals'
      logoURI: token.logoURI || token.logoUri || token.image || token.icon || null,
      tags: token.tags || [],  // Jupiter tags (verified, LSTs, etc.)
      verified: token.verified || (token.tags && token.tags.includes('verified')) || false,
      // Keep original fields for backward compatibility
      ...token,
      // Override with standardized values
      address,
      symbol,
      name,
      decimals
    };
  }).filter(token => {
    // Filter out invalid tokens - be less strict to include more tokens
    // Only require address (mint address is essential for routing)
    // Symbol/name are nice-to-have but not required for routing
    // After normalization, address is always in the 'address' field
    const address = token.address;
    return address && 
           typeof address === 'string' &&
           address.length > 0 &&
           address.length <= 44; // Valid Solana address length (base58, max 44 chars)
    // Note: We don't require symbol/name as some tokens might not have them but are still routable
  });
  
  if (tokens.length === 0) {
    console.warn('No valid tokens after normalization, using fallback');
    return getFallbackTokens();
  }
  
  // Ensure important tokens from fallback are always included (even if Jupiter has different versions)
  const importantTokens = getFallbackTokens().filter(t => {
    // Always include these specific tokens by address
    // NOTE: USX is NOT in Jupiter's official token list - we force-add it for user convenience
    // This may result in limited liquidity/routing compared to officially listed tokens
    const importantAddresses = [
      '6FrrzDk5mQARGc1TDYoyVnSyRdds1t4PbtohCD6p3tgG', // USX (NOT in Jupiter official list - force-added)
      '3ThdFZQKM6kRyVGLG48kaPg5TRMhYMKY1iCRa9xop1WC', // eUSX (NOT in Jupiter official list - force-added)
      'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', // JUP (Jupiter token - ensure it's included)
      'So11111111111111111111111111111111111111112', // SOL
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
    ];
    return importantAddresses.includes(t.address);
  });
  
  // Add important tokens if they're not already in the list
  for (const importantToken of importantTokens) {
    const exists = tokens.some(t => 
      (t.address || t.mintAddress || t.mint) === importantToken.address
    );
    if (!exists) {
      tokens.push(importantToken);
      console.log(`➕ Added important token: ${importantToken.symbol} (${importantToken.address.slice(0, 8)}...)`);
    } else {
      // Replace with fallback version if address matches (to ensure correct version)
      const index = tokens.findIndex(t => 
        (t.address || t.mintAddress || t.mint) === importantToken.address
      );
      if (index >= 0) {
        tokens[index] = importantToken;
        console.log(`🔄 Replaced token with fallback version: ${importantToken.symbol}`);
      }
    }
  }
  
  tokenListCache = tokens;
  tokenListCacheTime = now;
  console.log(`Cached ${tokens.length} tokens (including ${importantTokens.length} important fallback tokens)`);
  return tokenListCache;
}

// Fallback token list with popular Solana tokens
// NOTE: Tokens added here (like USX, eUSX) are NOT in Jupiter's official token list.
// Jupiter can route them but may have limited liquidity/routing support.
export function getFallbackTokens() {
  console.log('📋 Returning fallback token list (includes USX, eUSX - not in Jupiter official list)');
  return [
    {
      address: 'So11111111111111111111111111111111111111112',
      symbol: 'SOL',
      name: 'Solana',
      decimals: 9,
      logoURI: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/So11111111111111111111111111111111111111112/logo.png'
    },
    {
      address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      logoURI: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v/logo.png'
    },
    {
      address: '6FrrzDk5mQARGc1TDYoyVnSyRdds1t4PbtohCD6p3tgG',
      symbol: 'USX',
      name: 'USX',
      decimals: 6,
    },
    {
      address: '3ThdFZQKM6kRyVGLG48kaPg5TRMhYMKY1iCRa9xop1WC',
      symbol: 'eUSX',
      name: 'Solstice eUSX',
      decimals: 6,
    },
    {
      address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      symbol: 'USDT',
      name: 'Tether USD',
      decimals: 6,
      logoURI: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB/logo.png'
    },
    {
      address: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So',
      symbol: 'mSOL',
      name: 'Marinade SOL',
      decimals: 9,
      logoURI: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So/logo.png'
    },
    {
      address: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs',
      symbol: 'ETH',
      name: 'Ethereum (Wormhole)',
      decimals: 8,
      logoURI: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs/logo.png'
    },
    {
      address: 'A9mUU4qviSctJVPJdBJWkb28deg915LYJKrzQ19ji3FM',
      symbol: 'USDCet',
      name: 'USD Coin (Wormhole from Ethereum)',
      decimals: 6,
      logoURI: 'https://raw.githubusercontent.com/solana-labs/token-list/main/assets/mainnet/A9mUU4qviSctJVPJdBJWkb28deg915LYJKrzQ19ji3FM/logo.png'
    },
    {
      address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      symbol: 'BONK',
      name: 'Bonk',
      decimals: 5,
    },
    {
      address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
      symbol: 'WIF',
      name: 'dogwifhat',
      decimals: 6,
    },
    {
      address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
      symbol: 'RAY',
      name: 'Raydium',
      decimals: 6,
    },
    {
      address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
      symbol: 'JUP',
      name: 'Jupiter',
      decimals: 6,
    },
    {
      address: '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU',
      symbol: 'SAMO',
      name: 'Samoyedcoin',
      decimals: 9,
    },
    {
      address: 'SRMuApVNdxXokk5GT7XD5cUUgXMBCoAz2LHeuAoKWRt',
      symbol: 'SRM',
      name: 'Serum',
      decimals: 6,
    },
    {
      address: '9n4nbM75f5Ui33ZbPYXn59EwSgE8CGsHtAeTH5YFeJ9E',
      symbol: 'BTC',
      name: 'Bitcoin (Wormhole)',
      decimals: 8,
    },
    {
      address: '2FPyTwcZLUg1MDrwsyoP4D6s1tM7hAkHYRjkNb5w6Pxk',
      symbol: 'ETH',
      name: 'Ethereum',
      decimals: 6,
    },
    {
      address: 'So11111111111111111111111111111111111111112',
      symbol: 'WSOL',
      name: 'Wrapped SOL',
      decimals: 9,
    }
  ];
}

// Get token decimals from token list
export async function getTokenDecimals(mintAddress) {
  try {
    const tokens = await getTokenList();
    const token = tokens.find(t => 
      t.address === mintAddress || 
      t.mintAddress === mintAddress || 
      t.mint === mintAddress
    );
    return token?.decimals || 6; // Default to 6 decimals if not found
  } catch (error) {
    console.warn(`Could not fetch decimals for ${mintAddress}, defaulting to 6`);
    return 6;
  }
}
