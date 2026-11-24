using './main.bicep'

// Smallest tool-capable model this subscription has quota for (checked 2026-11-18).
// gpt-5.4-nano is cheaper but the subscription has 0 quota for it in every US region.
param modelName = 'gpt-5.4-mini'
param modelVersion = '2026-03-17'
param modelSku = 'DataZoneStandard'
param modelCapacity = 20

param budgetAmount = 20
