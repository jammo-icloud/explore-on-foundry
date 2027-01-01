// One MCP server app: a Flex Consumption plan (each holds one app), the Function app, and its roles.
// main.bicep makes two from the same code, told apart by APP_ROLE (src/mcp/server.ts):
// - copilot: what Microsoft 365 Copilot calls, including ask_advisor, plus the import worker;
// - tools:   what Foundry's agents call.
// Apart, because ask_advisor keeps a request open while Foundry calls tools. In one app, questions
// could take the request slots their own tools were waiting for.

param location string
param tags object
param name string
param planName string
@allowed([ 'copilot', 'tools' ])
param appRole string
param packageContainer string
param subnetId string = ''
@description('At most this many instances. You pay for use, so this caps a runaway, not the idle cost. At 2, calls waited up to a minute (docs/plan-and-log.md, 2026-12-28).')
param maxInstances int

@description('Memory of each instance, in MB.')
@allowed([ 512, 2048, 4096 ])
param instanceMemoryMB int = 512
param userAssignedIdentityId string = ''
@description('Settings on top of storage, telemetry and the role.')
param settings array

param storageName string
param appInsightsName string
param foundryName string
param searchName string
param mapsName string
param docIntelName string
@description('The vault this app may read secrets from. Empty: none.')
param vaultName string = ''
param roles object

var isCopilot = appRole == 'copilot'

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: storageName }
resource appInsights 'Microsoft.Insights/components@2020-02-02' existing = { name: appInsightsName }
resource foundry 'Microsoft.CognitiveServices/accounts@2026-09-01' existing = { name: foundryName }
resource search 'Microsoft.Search/searchServices@2024-06-01-preview' existing = { name: searchName }
resource maps 'Microsoft.Maps/accounts@2023-06-01' existing = { name: mapsName }
resource docIntel 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = { name: docIntelName }

resource plan 'Microsoft.Web/serverfarms@2024-04-01' = {
  name: planName
  location: location
  tags: tags
  kind: 'functionapp'
  sku: { name: 'FC1', tier: 'FlexConsumption' }
  properties: { reserved: true }
}

resource app 'Microsoft.Web/sites@2024-04-01' = {
  name: name
  location: location
  tags: tags
  kind: 'functionapp,linux'
  identity: empty(userAssignedIdentityId) ? { type: 'SystemAssigned' } : { type: 'SystemAssigned, UserAssigned', userAssignedIdentities: { '${userAssignedIdentityId}': {} } }
  properties: {
    serverFarmId: plan.id
    virtualNetworkSubnetId: empty(subnetId) ? null : subnetId
    httpsOnly: true
    siteConfig: {
      minTlsVersion: '1.2'
      appSettings: concat([
        { name: 'APP_ROLE', value: appRole }
        { name: 'AzureWebJobsStorage__accountName', value: storage.name }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
      ], settings)
    }
    functionAppConfig: {
      deployment: {
        storage: {
          type: 'blobContainer'
          value: '${storage.properties.primaryEndpoints.blob}${packageContainer}'
          authentication: { type: 'SystemAssignedIdentity' }
        }
      }
      scaleAndConcurrency: { maximumInstanceCount: maxInstances, instanceMemoryMB: instanceMemoryMB }
      runtime: { name: 'node', version: '24' }
    }
  }
}

resource storageRoles 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for roleId in [
  roles.storageBlobDataOwner
  roles.storageQueueDataContributor
  roles.storageTableDataContributor
]: {
  name: guid(storage.id, app.id, roleId)
  scope: storage
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleId)
  }
}]

// search_documents embeds the question; the import worker embeds passages and describes figures.
resource embedRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundry.id, app.id, roles.openAiUser)
  scope: foundry
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.openAiUser)
  }
}

// The import worker writes passages; the tools app only searches them.
var searchRole = isCopilot ? roles.searchIndexDataContributor : roles.searchIndexDataReader
resource searchRoleAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(search.id, app.id, searchRole)
  scope: search
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', searchRole)
  }
}

resource mapsRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(maps.id, app.id, roles.mapsContributor)
  scope: maps
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.mapsContributor)
  }
}

// Copilot app only: ask_advisor runs the Foundry agent, and the import worker reads PDFs.
resource foundryRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (isCopilot) {
  name: guid(foundry.id, app.id, roles.foundryUser)
  scope: foundry
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.foundryUser)
  }
}

resource docIntelRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (isCopilot) {
  name: guid(docIntel.id, app.id, roles.cognitiveServicesUser)
  scope: docIntel
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cognitiveServicesUser)
  }
}

// Read secret values, nothing else. Only the app that uses them gets this.
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' existing = if (!empty(vaultName)) { name: empty(vaultName) ? 'none' : vaultName }
resource vaultRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(vaultName)) {
  name: guid(resourceGroup().id, vaultName, app.id, roles.keyVaultSecretsUser)
  scope: vault
  properties: {
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
  }
}

output name string = app.name
output endpoint string = 'https://${app.properties.defaultHostName}/api/mcp'
