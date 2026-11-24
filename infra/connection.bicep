// Project connection that lets Foundry agents call the MCP server.
//
// Deployed by up.sh AFTER the Function is published, because the mcp_extension
// system key only exists once the MCP extension has started.
//
// The key travels as a secure parameter: it isn't stored in the deployment
// history and never lands in the repo. Anyone with access to the Foundry
// project can still read it from the connection (Microsoft's own caveat): see
// docs/plan-and-log.md, phase 1.

targetScope = 'resourceGroup'

param foundryAccountName string
param projectName string
param mcpEndpoint string

@secure()
param mcpKey string

@description('Connection name. Agents refer to it as project_connection_id.')
param connectionName string = 'explore-mcp'

@description('Header the credential goes in: x-functions-key for the Function itself, Authorization for an MCP gateway (mcpKey is then "Bearer <token>").')
param headerName string = 'x-functions-key'

param connectionDescription string = 'Explore MCP server on Azure Functions (seismic and wells tools). Header: x-functions-key = mcp_extension system key.'

resource foundry 'Microsoft.CognitiveServices/accounts@2026-09-01' existing = {
  name: foundryAccountName
}

resource project 'Microsoft.CognitiveServices/accounts/projects@2026-09-01' existing = {
  parent: foundry
  name: projectName
}

resource connection 'Microsoft.CognitiveServices/accounts/projects/connections@2026-09-01' = {
  parent: project
  name: connectionName
  properties: {
    category: 'RemoteTool'
    target: mcpEndpoint
    authType: 'CustomKeys'
    credentials: {
      keys: {
        '${headerName}': mcpKey
      }
    }
    isSharedToAll: false
    metadata: {
      description: connectionDescription
    }
  }
}

output connectionName string = connection.name
output connectionId string = connection.id
