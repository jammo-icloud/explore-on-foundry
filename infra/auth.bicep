// Sign-in for one MCP endpoint (deployed once per app): the Function app's built-in authentication (App Service
// authentication, "Easy Auth") with Microsoft Entra ID. Deployed by up.sh after the main build,
// once the app registration and the identities exist.
//
// Every request needs an Entra access token for this server (audience api://<client id>, or the
// Application ID URI Copilot's SSO registration adds), from an allowed client application:
// - on the Copilot app, Microsoft 365 Copilot's token store, for the declarative agent (Entra SSO);
// - on the tools app, the Foundry project's own managed identity, for the project connection explore-mcp;
// - the Azure CLI, for our own scripts, smoke test and viewer (as the signed-in user);
// - any others the caller passes (extraClientApps).
// A request without one gets 401, with protected resource metadata (WEBSITE_AUTH_PRM_DEFAULT_WITH_SCOPES)
// so an MCP client can find how to sign in.

targetScope = 'resourceGroup'

param functionAppName string
param clientId string
param tenantId string = tenant().tenantId
@description('App (client) id of the Foundry project\'s system-assigned identity. Set it on the tools app only.')
param foundryCallerClientId string = ''

@description('Let Microsoft 365 Copilot call. True on the Copilot app only.')
param allowCopilot bool = false

@description('Extra token audiences, such as the Application ID URI Copilot\'s Entra SSO registration gives.')
param extraAudiences array = []

@description('Extra client applications (app ids) allowed to call.')
param extraClientApps array = []

// Microsoft's own app ids: the Enterprise token store Copilot's SSO uses, and the Azure CLI.
var copilotTokenStore = 'ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b'
var azureCli = '04b07795-8ddb-461a-bbee-02f9e1bf7b46'

resource site 'Microsoft.Web/sites@2024-04-01' existing = {
  name: functionAppName
}

resource auth 'Microsoft.Web/sites/config@2024-04-01' = {
  parent: site
  name: 'authsettingsV2'
  properties: {
    platform: { enabled: true }
    globalValidation: {
      requireAuthentication: true
      unauthenticatedClientAction: 'Return401'
    }
    httpSettings: { requireHttps: true }
    identityProviders: {
      azureActiveDirectory: {
        enabled: true
        registration: {
          clientId: clientId
          openIdIssuer: '${environment().authentication.loginEndpoint}${tenantId}/v2.0'
        }
        validation: {
          allowedAudiences: concat([ 'api://${clientId}', clientId ], extraAudiences)
          defaultAuthorizationPolicy: {
            allowedApplications: concat([ azureCli ], allowCopilot ? [ copilotTokenStore ] : [], empty(foundryCallerClientId) ? [] : [ foundryCallerClientId ], extraClientApps)
          }
        }
      }
    }
    login: { tokenStore: { enabled: false } }
  }
}
