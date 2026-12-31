// The one place for secrets a person has to supply (infra/secrets.json lists them; none is needed by default).
// Everything else here signs in with managed identities. The vault holds no values when it is made:
// scripts/secrets.mjs stores them, through Azure Resource Manager, which the vault's closed network doesn't
// block (https://learn.microsoft.com/en-us/azure/key-vault/general/network-security).

param location string
param tags object
param name string
@description('Subnet for the private endpoint, and the network to resolve it in. Empty: the vault keeps its public endpoint, still with Entra sign-in and roles.')
param endpointSubnetId string = ''
param vnetId string = ''

var private = !empty(endpointSubnetId)

resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: name
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 7
    publicNetworkAccess: private ? 'Disabled' : 'Enabled'
    networkAcls: { defaultAction: private ? 'Deny' : 'Allow', bypass: 'None' }
  }
}

resource dns 'Microsoft.Network/privateDnsZones@2020-06-01' = if (private) {
  name: 'privatelink.vaultcore.azure.net'
  location: 'global'
  tags: tags
}

resource dnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2020-06-01' = if (private) {
  parent: dns
  name: 'link-${name}'
  location: 'global'
  tags: tags
  properties: { registrationEnabled: false, virtualNetwork: { id: vnetId } }
}

resource endpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = if (private) {
  name: 'pe-${name}'
  location: location
  tags: tags
  properties: {
    subnet: { id: endpointSubnetId }
    privateLinkServiceConnections: [ { name: 'vault', properties: { privateLinkServiceId: vault.id, groupIds: [ 'vault' ] } } ]
  }
}

resource endpointDns 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2024-05-01' = if (private) {
  parent: endpoint
  name: 'default'
  properties: { privateDnsZoneConfigs: [ { name: 'vault', properties: { privateDnsZoneId: dns.id } } ] }
}

output name string = vault.name
output uri string = vault.properties.vaultUri
