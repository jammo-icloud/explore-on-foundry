// Explore on Foundry: everything the demo needs, in one resource group.
//
//   MCP server:  two Function apps (Flex Consumption), one for Copilot and one for Foundry's tools,
//                + storage + App Insights/Log Analytics
//   Network:     a virtual network and private endpoints, so storage is never on the internet
//   Foundry:     AI Services account + project + one small model deployment
//   Guard rails: resource-group budget that alerts the subscription Owner role
//
// Deployed by scripts/up.sh, removed by scripts/down.sh. Don't hand-edit resources
// in the portal; change this file and run up.sh again.

targetScope = 'resourceGroup'

@description('Region for every resource.')
param location string = resourceGroup().location

@description('Short, lowercase prefix used in resource names.')
@maxLength(12)
param namePrefix string = 'explore'

@description('Object id of the person running up.sh. Gets the Foundry User role on the account so they can build and run agents.')
param userPrincipalId string = ''

@description('Model to deploy. Must have quota in this subscription and region (check with: az cognitiveservices usage list -l <region>).')
param modelName string = 'gpt-5.4-mini'

@description('Model version, as listed by: az cognitiveservices model list -l <region>.')
param modelVersion string = '2026-03-17'

@description('Deployment type for the model: GlobalStandard or DataZoneStandard.')
@allowed([ 'GlobalStandard', 'DataZoneStandard' ])
param modelSku string = 'DataZoneStandard'

@description('Model capacity in thousands of tokens per minute. Small on purpose.')
param modelCapacity int = 20

@description('When set, the project allows MCP tools only at this URL (toolControls, deny by default). Foundry enforces it when an agent runs. up.sh passes the MCP gateway\'s URL while one is on (docs/gateway-hook.md).')
param allowedMcpServerUrl string = ''

@description('Monthly budget for this resource group, in the subscription currency.')
param budgetAmount int = 20

@description('First day of the budget period. Must be the first of a month.')
param budgetStartDate string = '${utcNow('yyyy-MM')}-01'

@description('Tags applied to every resource.')
param tags object = {
  purpose: 'foundry-learning'
  demo: 'explore-on-foundry'
}

@description('Per-build id, kept as the resource group tag buildId. up.sh picks a new one for each new resource group, so a rebuild after down.sh never reuses a purged Foundry account name: Foundry\'s agent service can answer "Project not found" for a recreated name. Empty keeps the original naming.')
param buildId string = ''

@description('Document Intelligence tier. F0 reads only the first two pages of each file, so S0 (pay per page; about $10 per 1,000 pages for layout) is the default.')
param docIntelSku string = 'S0'

@description('Region for AI Search. Free-tier capacity varies by region (eastus2 had none on 2026-11-19).')
param searchLocation string = 'eastus'

@description('AI Search tier: free (one per subscription) or basic (about $75 a month).')
@allowed([ 'free', 'basic' ])
param searchSku string = 'free'

@description('Embeddings model for document search.')
param embedModel string = 'text-embedding-3-small'

@description('Region for Azure Maps (Gen2 accounts are offered in only a few regions; East US is the nearest to eastus2).')
param mapsLocation string = 'eastus'

@description('The Entra app registration that secures the MCP endpoint (scripts/entra-app.sh writes it). Empty: the endpoint has no sign-in yet and refuses every call once deployed.')
param entraClientId string = ''

@description('The company profile, a file in profiles/ (docs/plan-ingestion.md).')
param companyProfile string = 'otway'

@description('What draws the map (docs/plan-maps.md). Leaflet is flat and starts anywhere; cesium is 3D, shows depth, and falls back to leaflet where it can\'t start.')
@allowed([ 'leaflet', 'cesium' ])
param mapEngine string = 'leaflet'

@description('Background map in saved reports. usgs covers the US only, and USGS then sees which area each report shows. Azure Maps can\'t be used: its terms forbid saving tiles.')
@allowed([ 'none', 'usgs' ])
param reportBackground string = 'usgs'

@description('Where "Open in Explore" in a saved report goes: Copilot, or this install\'s own agent there.')
param exploreUrl string = 'https://m365.cloud.microsoft/chat'

@description('Make a Key Vault for the secrets in infra/secrets.json. Only an install that uses one of them needs it (Mapbox).')
param keyVault bool = false

@description('Entra object ids of the data stewards, comma-separated. Empty: whoever runs up.sh.')
param dataStewards string = ''

@description('Keep storage off the internet: public network access disabled, and the Function reaches it through private endpoints (about $23 a month). Some tenants enforce this by policy. False leaves the public endpoint on (Entra sign-in still required), which scripts/wells.mjs needs.')
param privateStorage bool = true

@description('The research agent ask_advisor calls (scripts/agent.mjs).')
param advisorAgent string = 'explore-advisor'

@description('At most this many instances of each Function app.')
param maxInstances int = 10

@description('Memory of the Copilot app, which also reads imported files, in MB. 512 is enough for PDFs up to about 50 MB.')
@allowed([ 512, 2048, 4096 ])
param appMemoryMB int = 512

var suffix = take(empty(buildId) ? uniqueString(resourceGroup().id) : uniqueString(resourceGroup().id, buildId), 6)
var functionAppName = '${namePrefix}-mcp-${suffix}'
var toolsAppName = '${namePrefix}-tools-${suffix}'
var storageName = take('st${namePrefix}mcp${suffix}', 24)
var foundryName = 'aif-${namePrefix}-${suffix}'
var packageContainer = 'app-package'
var vaultName = 'kv-${namePrefix}-${suffix}'

// Built-in role ids.
var roles = {
  storageBlobDataOwner: 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b'
  storageQueueDataContributor: '974c5e8b-45b9-4653-ba55-5f855dd0fb88'
  storageTableDataContributor: '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3'
  foundryUser: '53ca6127-db72-4b80-b1b0-d745d6d5456d'
  mapsSearchRenderReader: '6be48352-4f82-47c9-ad5e-0acacefdb005'
  mapsContributor: 'dba33070-676a-4fb0-87fa-064dc56ff7fb'
  cognitiveServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
  openAiUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
  searchIndexDataContributor: '8ebe5a00-799e-43f5-93ac-243d3dce84a7'
  searchIndexDataReader: '1407120a-92aa-4202-b7e9-c0e197c71c8f'
  searchServiceContributor: '7ca78c08-252a-4471-8644-bb5ff32d4ba0'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  storageBlobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
}

// ---------- Observability ----------

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-${namePrefix}-${suffix}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    workspaceCapping: { dailyQuotaGb: json('0.1') }
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-${namePrefix}-${suffix}'
  location: location
  kind: 'web'
  tags: tags
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
  }
}

// ---------- Private network for storage ----------
// The Function joins the `functions` subnet and reaches blobs, queues and tables through private
// endpoints in the other one; the private DNS zones make the usual storage names resolve there.
// Everything else it calls (Foundry, Search, Maps, Graph, USGS) stays on its public endpoint.
// The Function's own endpoint also stays public: Copilot and Foundry call it, with an Entra token.

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = if (privateStorage) {
  name: 'vnet-${namePrefix}-${suffix}'
  location: location
  tags: tags
  properties: {
    addressSpace: { addressPrefixes: [ '10.20.0.0/24' ] }
    subnets: [
      {
        name: 'functions'
        properties: {
          addressPrefix: '10.20.0.0/26'
          // Flex Consumption's delegation; it can't share a subnet with private endpoints.
          delegations: [ { name: 'flex', properties: { serviceName: 'Microsoft.App/environments' } } ]
        }
      }
      {
        name: 'endpoints'
        properties: { addressPrefix: '10.20.0.64/27' }
      }
    ]
  }
}

var storageServices = privateStorage ? [ 'blob', 'queue', 'table' ] : []

resource storageDns 'Microsoft.Network/privateDnsZones@2020-06-01' = [for svc in storageServices: {
  name: 'privatelink.${svc}.${environment().suffixes.storage}'
  location: 'global'
  tags: tags
}]

resource storageDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = [for (svc, i) in storageServices: {
  parent: storageDns[i]
  name: 'link-${namePrefix}'
  location: 'global'
  tags: tags
  properties: { registrationEnabled: false, virtualNetwork: { id: vnet.id } }
}]

resource storageEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = [for svc in storageServices: {
  name: 'pe-${namePrefix}-${svc}-${suffix}'
  location: location
  tags: tags
  properties: {
    subnet: { id: '${vnet.id}/subnets/endpoints' }
    privateLinkServiceConnections: [ { name: svc, properties: { privateLinkServiceId: storage.id, groupIds: [ svc ] } } ]
  }
}]

resource storageEndpointDns 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2024-05-01' = [for (svc, i) in storageServices: {
  parent: storageEndpoint[i]
  name: 'default'
  properties: { privateDnsZoneConfigs: [ { name: svc, properties: { privateDnsZoneId: storageDns[i].id } } ] }
}]

// ---------- MCP server: Azure Functions (Flex Consumption) ----------

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false // the Function app uses its managed identity
    supportsHttpsTrafficOnly: true
    publicNetworkAccess: privateStorage ? 'Disabled' : 'Enabled'
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
}

resource packageBlobs 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = [for c in [ packageContainer, '${packageContainer}-tools' ]: {
  parent: blobService
  name: c
}]

// ---------- Identities for sign-in (no secrets anywhere) ----------
// The Function's credential for the on-behalf-of exchange to Microsoft Graph: a federated
// credential on the app registration trusts this identity (scripts/entra-app.sh), so the
// Function can read a SharePoint file the signed-in user points at, as that user.
resource oboIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${namePrefix}-obo-${suffix}'
  location: location
  tags: tags
}

// Two apps from one package (infra/function-app.bicep says why). Copilot's keeps the first name: its
// address is registered in the Teams Developer Portal.
var subnetId = privateStorage ? '${vnet.id}/subnets/functions' : ''
var sharedSettings = [
  // show_map hands the map widget a short-lived Azure Maps SAS token (src/lib/maps-token.ts).
  { name: 'MAPS_ACCOUNT_ID', value: maps.id }
  { name: 'MAPS_SAS_PRINCIPAL_ID', value: mapsSigner.properties.principalId }
  { name: 'MAPS_REGION', value: mapsLocation }
  { name: 'MAP_ENGINE', value: mapEngine }
  { name: 'REPORT_BACKGROUND', value: reportBackground }
  { name: 'EXPLORE_URL', value: exploreUrl }
  // Document search (src/lib/azure-ai.ts): embeddings and the index. Entra only.
  { name: 'AOAI_ENDPOINT', value: 'https://${foundryName}.openai.azure.com/' }
  { name: 'EMBED_DEPLOYMENT', value: embedModel }
  { name: 'SEARCH_ENDPOINT', value: 'https://${search.name}.search.windows.net' }
  { name: 'SEARCH_INDEX', value: 'passages' }
  // The ingestion core (src/lib/live.ts): this company's profile, and who may approve data rules.
  { name: 'PROFILE', value: companyProfile }
  { name: 'DATA_STEWARDS', value: empty(dataStewards) ? userPrincipalId : dataStewards }
  // Protected resource metadata (RFC 9728), so an MCP client can find how to sign in (infra/auth.bicep).
  { name: 'WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES', value: empty(entraClientId) ? '' : 'api://${entraClientId}/user_impersonation' }
]
var copilotSettings = [
  // The import worker: reading PDFs, and one vision call per figure on the demo's own model.
  { name: 'DOCINTEL_ENDPOINT', value: docIntel.properties.endpoint }
  { name: 'CHAT_DEPLOYMENT', value: modelName }
  { name: 'FIGURE_TOKENS_PER_MINUTE', value: string(modelCapacity * 500) } // half the model's allowance (capacity is in thousands): the rest is for people asking questions
  // ask_advisor (src/lib/advisor.ts): the Foundry research agent, called as this app's identity.
  { name: 'FOUNDRY_PROJECT_ENDPOINT', value: 'https://${foundryName}.services.ai.azure.com/api/projects/${namePrefix}' }
  { name: 'ADVISOR_AGENT', value: advisorAgent }
  // The SharePoint import, as the signed-in user (src/lib/sharepoint.ts).
  { name: 'ENTRA_TENANT_ID', value: tenant().tenantId }
  { name: 'ENTRA_APP_CLIENT_ID', value: entraClientId }
  { name: 'OBO_MI_CLIENT_ID', value: oboIdentity.properties.clientId }
]

// Secrets a person supplies. The setting only points at the vault, and Azure fills it in for the app. Until
// the secret is stored the app sees the pointer itself, which the code counts as not set.
module vault 'vault.bicep' = if (keyVault) {
  name: 'explore-vault'
  params: {
    location: location
    tags: tags
    name: vaultName
    endpointSubnetId: privateStorage ? '${vnet.id}/subnets/endpoints' : ''
    vnetId: privateStorage ? vnet.id : ''
  }
}
var secretSettings = [for s in loadJsonContent('secrets.json'): {
  name: s.setting
  value: '@Microsoft.KeyVault(VaultName=${vaultName};SecretName=${s.name})'
}]

module copilotApp 'function-app.bicep' = {
  name: 'explore-app-copilot'
  params: {
    location: location
    tags: tags
    name: functionAppName
    planName: 'asp-${namePrefix}-${suffix}'
    appRole: 'copilot'
    packageContainer: packageContainer
    subnetId: subnetId
    maxInstances: maxInstances
    instanceMemoryMB: appMemoryMB
    userAssignedIdentityId: oboIdentity.id
    settings: concat(sharedSettings, copilotSettings, [ { name: 'APP_MEMORY_MB', value: string(appMemoryMB) } ], keyVault ? secretSettings : [])
    vaultName: keyVault ? vault!.outputs.name : ''
    storageName: storage.name
    appInsightsName: appInsights.name
    foundryName: foundry.name
    searchName: search.name
    mapsName: maps.name
    docIntelName: docIntel.name
    roles: roles
  }
  dependsOn: [ packageBlobs, storageDnsLink, storageEndpointDns ] // storage must be reachable before the app starts
}

module toolsApp 'function-app.bicep' = {
  name: 'explore-app-tools'
  params: {
    location: location
    tags: tags
    name: toolsAppName
    planName: 'asp-${namePrefix}-tools-${suffix}'
    appRole: 'tools'
    packageContainer: '${packageContainer}-tools'
    subnetId: subnetId
    maxInstances: maxInstances
    settings: sharedSettings
    storageName: storage.name
    appInsightsName: appInsights.name
    foundryName: foundry.name
    searchName: search.name
    mapsName: maps.name
    docIntelName: docIntel.name
    roles: roles
  }
  // After the other app: both join the same subnet, and Azure refuses one of them when they join at once (2027-01-01).
  dependsOn: [ packageBlobs, storageDnsLink, storageEndpointDns, copilotApp ]
}

// ---------- Foundry: account, project, model ----------

resource foundry 'Microsoft.CognitiveServices/accounts@2026-09-01' = {
  name: foundryName
  location: location
  tags: tags
  kind: 'AIServices'
  sku: { name: 'S0' }
  identity: { type: 'SystemAssigned' }
  properties: {
    allowProjectManagement: true
    customSubDomainName: foundryName
    publicNetworkAccess: 'Enabled'
    disableLocalAuth: true // Entra only, no account keys
  }
}

// 2026-11-01 for toolControls (first in 2026-09-15-preview; earlier versions ignore it silently).
resource project 'Microsoft.CognitiveServices/accounts/projects@2026-11-01' = {
  parent: foundry
  name: namePrefix
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  properties: union({
    displayName: 'Explore on Foundry (oil and gas)'
    description: 'Learning build: Explore advisors as Foundry agents, with MCP tools on Azure Functions.'
  }, empty(allowedMcpServerUrl) ? {} : {
    toolControls: { defaultAction: 'Deny', allowedTools: [ { type: 'mcp', serverUrl: allowedMcpServerUrl } ] }
  })
}

resource model 'Microsoft.CognitiveServices/accounts/deployments@2026-09-01' = {
  parent: foundry
  name: modelName
  sku: { name: modelSku, capacity: modelCapacity }
  properties: {
    model: { format: 'OpenAI', name: modelName, version: modelVersion }
  }
  dependsOn: [ project ] // account child operations conflict if run in parallel
}

// Agent tracing goes to the same App Insights as the Function, so one query shows
// both sides of a tool call: Foundry's span and the MCP server's request.
resource tracing 'Microsoft.CognitiveServices/accounts/connections@2026-09-01' = {
  parent: foundry
  name: 'appinsights'
  properties: {
    category: 'AppInsights'
    target: appInsights.id
    authType: 'ApiKey'
    isSharedToAll: true
    credentials: { key: appInsights.properties.ConnectionString }
    metadata: { ApiType: 'Azure', ResourceId: appInsights.id }
  }
  dependsOn: [ model ]
}

// The person running up.sh can read the well action log and write reset markers
// (scripts/wells.mjs). Shared keys are off, so this is data-plane RBAC.
resource userTableRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(userPrincipalId)) {
  name: guid(storage.id, userPrincipalId, roles.storageTableDataContributor)
  scope: storage
  properties: {
    principalId: userPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageTableDataContributor)
  }
}

resource userFoundryRole'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(userPrincipalId)) {
  name: guid(foundry.id, userPrincipalId, roles.foundryUser)
  scope: foundry
  properties: {
    principalId: userPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.foundryUser)
  }
}

// ---------- Cost guard rail ----------

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: 'budget-${namePrefix}-${suffix}'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetStartDate }
    notifications: {
      actual50: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 50, thresholdType: 'Actual', contactEmails: [], contactRoles: [ 'Owner' ] }
      actual80: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 80, thresholdType: 'Actual', contactEmails: [], contactRoles: [ 'Owner' ] }
      forecast100: { enabled: true, operator: 'GreaterThanOrEqualTo', threshold: 100, thresholdType: 'Forecasted', contactEmails: [], contactRoles: [ 'Owner' ] }
    }
  }
}

// ---------- Documents: Document Intelligence, AI Search, embeddings ----------
// A customer's files are read (prebuilt-layout), cut into cited passages, embedded and indexed for
// hybrid search. No keys: local auth is off on both services, and every caller uses Entra.
// No data lake in this iteration; curated records go to Table storage (src/lib/doc-store.ts).

resource docIntel 'Microsoft.CognitiveServices/accounts@2024-10-01' = {
  name: 'di-${namePrefix}-${suffix}'
  location: location
  tags: tags
  kind: 'FormRecognizer'
  sku: { name: docIntelSku }
  properties: {
    customSubDomainName: 'di-${namePrefix}-${suffix}' // Entra auth needs a custom subdomain
    disableLocalAuth: true
    publicNetworkAccess: 'Enabled'
  }
}

resource search 'Microsoft.Search/searchServices@2024-06-01-preview' = {
  name: 'srch-${namePrefix}-${suffix}'
  location: searchLocation
  tags: tags
  sku: { name: searchSku } // free: one per subscription, 50 MB, 3 indexes, vector search included
  properties: {
    disableLocalAuth: true
    publicNetworkAccess: 'enabled'
  }
}

resource embedding 'Microsoft.CognitiveServices/accounts/deployments@2026-09-01' = {
  parent: foundry
  name: embedModel
  sku: { name: 'DataZoneStandard', capacity: 50 }
  properties: { model: { format: 'OpenAI', name: embedModel, version: '1' } }
  dependsOn: [ model ] // one account child operation at a time
}

// You: create the index, and query it from scripts.
resource userBlobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(userPrincipalId)) {
  name: guid(storage.id, userPrincipalId, roles.storageBlobDataContributor)
  scope: storage
  properties: {
    principalId: userPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataContributor)
  }
}

resource userSearchSvcRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(userPrincipalId)) {
  name: guid(search.id, userPrincipalId, roles.searchServiceContributor)
  scope: search
  properties: {
    principalId: userPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.searchServiceContributor)
  }
}

resource userSearchDataRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(userPrincipalId)) {
  name: guid(search.id, userPrincipalId, roles.searchIndexDataContributor)
  scope: search
  properties: {
    principalId: userPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.searchIndexDataContributor)
  }
}

resource userDocIntelRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (!empty(userPrincipalId)) {
  name: guid(docIntel.id, userPrincipalId, roles.cognitiveServicesUser)
  scope: docIntel
  properties: {
    principalId: userPrincipalId
    principalType: 'User'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cognitiveServicesUser)
  }
}

// ---------- Azure Maps: tiles for the map widget ----------
// The widget runs in an MCP host's sandboxed frame and can't sign in, so it gets a SAS token:
// - signed for mapsSigner, which may only search and render (no data writes);
// - minted by the Function's identity, which holds Azure Maps Contributor on this account only;
// - 30 minutes, 20 requests a second, this region only (src/lib/maps-token.ts).
// SAS needs local auth on (disableLocalAuth would switch SAS off too). Nothing reads the keys.

resource mapsSigner 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-maps-${suffix}'
  location: mapsLocation
  tags: tags
}

resource maps 'Microsoft.Maps/accounts@2023-06-01' = {
  name: 'map-${namePrefix}-${suffix}'
  location: mapsLocation
  tags: tags
  sku: { name: 'G2' }
  kind: 'Gen2'
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${mapsSigner.id}': {} } }
  properties: { disableLocalAuth: false }
}

resource mapsSignerRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(maps.id, mapsSigner.id, roles.mapsSearchRenderReader)
  scope: maps
  properties: {
    principalId: mapsSigner.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.mapsSearchRenderReader)
  }
}

// ---------- Outputs (read by the scripts) ----------

// Two MCP endpoints (src/functions/mcp.ts on an HTTP trigger): Copilot's, and the one Foundry's agents
// call. mcpAudience is what a caller's Entra token must be for, on both.
output functionAppName string = copilotApp.outputs.name
output mcpEndpoint string = copilotApp.outputs.endpoint
output toolsAppName string = toolsApp.outputs.name
output toolsEndpoint string = toolsApp.outputs.endpoint
output mcpAudience string = empty(entraClientId) ? '' : 'api://${entraClientId}'
output entraClientId string = entraClientId
output tenantId string = tenant().tenantId
output oboIdentityPrincipalId string = oboIdentity.properties.principalId
// Foundry calls the tools endpoint as the project's own identity (connection explore-mcp). The endpoint's
// sign-in needs its app id, which the scripts look up from this (foundry_caller in _common.sh).
output foundryProjectPrincipalId string = project.identity.principalId
output foundryAccountName string = foundry.name
output foundryProjectName string = project.name
output foundryProjectEndpoint string = 'https://${foundryName}.services.ai.azure.com/api/projects/${project.name}'
output modelDeploymentName string = model.name
output appInsightsName string = appInsights.name
output logWorkspaceName string = logs.name
output budgetName string = budget.name
output storageAccountName string = storage.name
output storagePrivate bool = privateStorage
output suffix string = suffix
output vaultName string = keyVault ? vaultName : ''
output mapsAccountName string = maps.name
output searchServiceName string = search.name
output searchEndpoint string = 'https://${search.name}.search.windows.net'
output docIntelEndpoint string = docIntel.properties.endpoint
output aoaiEndpoint string = 'https://${foundryName}.openai.azure.com/'
output embedDeployment string = embedModel
