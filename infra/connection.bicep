// Project connection that lets Foundry agents call the MCP server.
//
// Deployed by up.sh after the Function is published and its sign-in is on. By default Foundry
// signs in with its managed identity (ProjectManagedIdentity); a gateway's own connection can
// still carry a key in a header (CustomKeys).
//
// With CustomKeys, the key travels as a secure parameter: it isn't stored in the deployment
// history and never lands in the repo. Anyone with access to the Foundry
// project can still read it from the connection (Microsoft's own caveat): see
// docs/plan-and-log.md, phase 1.

targetScope = 'resourceGroup'

param foundryAccountName string
param projectName string
param mcpEndpoint string

@description('CustomKeys: a key in a header (an MCP gateway\'s Bearer token). ProjectManagedIdentity: Foundry signs in with its managed identity, for the audience below (the demo\'s own endpoint).')
@allowed([ 'CustomKeys', 'ProjectManagedIdentity' ])
param authType string = 'CustomKeys'

@description('With ProjectManagedIdentity: the Entra audience of the endpoint (api://<client id>).')
param audience string = ''

@secure()
param mcpKey string = ''

@description('Connection name. Agents refer to it as project_connection_id.')
param connectionName string = 'explore-mcp'

@description('With CustomKeys: the header the credential goes in (Authorization, with mcpKey "Bearer <token>").')
param headerName string = 'Authorization'

param connectionDescription string = 'Explore MCP server on Azure Functions: seismic, wells, map and document tools.'

resource foundry 'Microsoft.CognitiveServices/accounts@2026-09-01' existing = {
  name: foundryAccountName
}

resource project 'Microsoft.CognitiveServices/accounts/projects@2026-09-01' existing = {
  parent: foundry
  name: projectName
}

// The audience's place for ProjectManagedIdentity (metadata.audience) follows the portal's
// "Microsoft Entra / Project Managed Identity" connection; checked on the first deploy (plan and log).
resource connection 'Microsoft.CognitiveServices/accounts/projects/connections@2026-09-01' = {
  parent: project
  name: connectionName
  properties: authType == 'ProjectManagedIdentity' ? {
    category: 'RemoteTool'
    target: mcpEndpoint
    authType: 'ProjectManagedIdentity'
    isSharedToAll: false
    metadata: {
      description: connectionDescription
      audience: audience
    }
  } : {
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
