// server.ts - Complete MCP Agent for UI Generation
import express from 'express';
import axios from 'axios';
import OpenAI from 'openai';
import cors from 'cors';

// Types
interface MCPTool {
  name: string;
  description: string;
  endpoint: string;
  method: 'GET' | 'POST';
}

interface ToolResult {
  success: boolean;
  data?: any;
  error?: string;
  toolName: string;
}

// MCP Agent Class
class MCPAgent {
  private openai: OpenAI;
  private tools: MCPTool[] = [];

  constructor(openaiApiKey: string) {
    this.openai = new OpenAI({ apiKey: openaiApiKey });
    this.initializeTools();
  }

  private initializeTools() {
    this.tools = [
      {
        name: 'documentation_tool',
        description: 'Fetches documentation and API specs stored as LLMs.txt format',
        endpoint: 'http://localhost:8080/docs', // Your MCP documentation tool
        method: 'GET'
      },
      {
        name: 'data_fetcher',
        description: 'Fetches sample data for UI components (users, products, analytics)',
        endpoint: 'http://localhost:3000/api/sample-data', // Internal data endpoint
        method: 'GET'
      }
    ];
  }

  // Select best tools for the query
  private async selectTools(query: string): Promise<MCPTool[]> {
    const prompt = `
Query: "${query}"

Available tools:
1. documentation_tool: Fetches documentation and API specs
2. data_fetcher: Fetches sample data for UI components

Select tools needed (respond with tool names, comma-separated):`;

    try {
      const response = await this.openai.chat.completions.create({
        model: "gpt-4",
        messages: [{ role: "user", content: prompt }],
        max_tokens: 50,
        temperature: 0.3
      });

      const selectedNames = response.choices[0].message.content
        ?.toLowerCase()
        .split(',')
        .map(s => s.trim()) || [];

      return this.tools.filter(tool => 
        selectedNames.some(name => tool.name.includes(name))
      );
    } catch (error) {
      console.error('Tool selection failed:', error);
      return [this.tools[0]]; // Fallback to first tool
    }
  }

  // Execute a tool
  private async executeTool(tool: MCPTool, params: any = {}): Promise<ToolResult> {
    try {
      const config = {
        method: tool.method,
        url: tool.endpoint,
        ...(tool.method === 'GET' ? { params } : { data: params }),
        timeout: 10000
      };

      const response = await axios(config);
      
      return {
        success: true,
        data: response.data,
        toolName: tool.name
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.response?.data?.message || error.message,
        toolName: tool.name
      };
    }
  }

  // Generate React UI component
  private async generateUI(data: any, query: string): Promise<string> {
    const prompt = `
User wants: "${query}"

Available data:
${JSON.stringify(data, null, 2)}

Generate a complete React functional component with:
- Modern React hooks (useState, useEffect if needed)
- Tailwind CSS for styling
- Responsive design
- Handle loading and error states
- Make it visually appealing and interactive

Return ONLY the React component code:`;

    try {
      const response = await this.openai.chat.completions.create({
        model: "gpt-4",
        messages: [{ role: "user", content: prompt }],
        max_tokens: 1500,
        temperature: 0.4
      });

      return response.choices[0].message.content || '// UI generation failed';
    } catch (error) {
      console.error('UI generation failed:', error);
      return '// UI generation failed';
    }
  }

  // Main processing method
  async processQuery(query: string) {
    console.log('🔍 Processing:', query);

    // 1. Select and execute tools
    const selectedTools = await this.selectTools(query);
    const toolResults: ToolResult[] = [];

    for (const tool of selectedTools) {
      console.log('🔧 Executing:', tool.name);
      const result = await this.executeTool(tool);
      toolResults.push(result);
    }

    // 2. Combine successful results
    const successfulData = toolResults
      .filter(r => r.success)
      .reduce((acc, result) => {
        acc[result.toolName] = result.data;
        return acc;
      }, {} as Record<string, any>);

    // 3. Generate UI component
    console.log('🎨 Generating UI...');
    const uiCode = await this.generateUI(successfulData, query);

    return {
      toolResults,
      generatedUI: uiCode,
      summary: `Used ${toolResults.filter(r => r.success).length} tools successfully`
    };
  }
}

// Express Server
class MCPServer {
  private app = express();
  private agent: MCPAgent;

  constructor(openaiApiKey: string) {
    this.agent = new MCPAgent(openaiApiKey);
    this.setupMiddleware();
    this.setupRoutes();
  }

  private setupMiddleware() {
    this.app.use(cors());
    this.app.use(express.json());
    this.app.use(express.static('public'));
  }

  private setupRoutes() {
    // Health check
    this.app.get('/health', (req, res) => {
      res.json({ status: 'ok', timestamp: new Date().toISOString() });
    });

    // Sample data endpoint (simulates your data source)
    this.app.get('/api/sample-data', (req, res) => {
      const { type = 'users' } = req.query;
      
      const sampleData = {
        users: [
          { id: 1, name: 'John Doe', email: 'john@example.com', role: 'admin' },
          { id: 2, name: 'Jane Smith', email: 'jane@example.com', role: 'user' },
          { id: 3, name: 'Bob Johnson', email: 'bob@example.com', role: 'user' }
        ],
        analytics: {
          totalUsers: 1250,
          activeUsers: 890,
          newUsers: 45,
          chartData: [
            { date: '2024-01-15', users: 120 },
            { date: '2024-01-16', users: 135 },
            { date: '2024-01-17', users: 142 }
          ]
        },
        products: [
          { id: 1, name: 'Product A', price: 99.99, category: 'Electronics' },
          { id: 2, name: 'Product B', price: 149.99, category: 'Gadgets' }
        ]
      };

      res.json(sampleData[type as keyof typeof sampleData] || sampleData.users);
    });

    // Main agent endpoint
    this.app.post('/api/generate-ui', async (req, res) => {
      try {
        const { query } = req.body;
        
        if (!query) {
          return res.status(400).json({ error: 'Query required' });
        }

        const result = await this.agent.processQuery(query);
        res.json({ success: true, result });

      } catch (error: any) {
        console.error('Error:', error);
        res.status(500).json({ 
          success: false, 
          error: error.message 
        });
      }
    });
  }

  start(port = 3000) {
    this.app.listen(port, () => {
      console.log(`
🚀 MCP Agent Server running on http://localhost:${port}

🔧 Available Tools:
  - Documentation Tool (your MCP): http://localhost:8080/docs
  - Sample Data Tool: http://localhost:3000/api/sample-data

🎯 Usage:
  POST /api/generate-ui
  { "query": "Create a user dashboard with analytics" }
      `);
    });
  }
}

// Start server
if (require.main === module) {
  const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
  
  if (!OPENAI_API_KEY) {
    console.error('❌ Set OPENAI_API_KEY environment variable');
    process.exit(1);
  }

  const server = new MCPServer(OPENAI_API_KEY);
  server.start();
}

export { MCPAgent, MCPServer };