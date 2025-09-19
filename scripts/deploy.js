const hre = require("hardhat");

async function main() {
  // Deploy Roles (if it’s standalone, else skip)
  // const Roles = await hre.ethers.getContractFactory("Roles");
  // const roles = await Roles.deploy();
  // await roles.waitForDeployment();
  // console.log("✅ Roles deployed to:", await roles.getAddress());

  // Deploy SupplyChain
  const SupplyChain = await hre.ethers.getContractFactory("SupplyChain");
  const supplyChain = await SupplyChain.deploy();
  await supplyChain.waitForDeployment();
  console.log("SupplyChain deployed to:", await supplyChain.getAddress());

  // Deploy Farmer (if separate contract)
  // const Farmer = await hre.ethers.getContractFactory("Farmer");
  // const farmer = await Farmer.deploy();
  // await farmer.waitForDeployment();
  // console.log("Farmer deployed to:", await farmer.getAddress());

  // Deploy Manufacturer (if separate contract)
  // const Manufacturer = await hre.ethers.getContractFactory("Manufacturer");
  // const manufacturer = await Manufacturer.deploy();
  // await manufacturer.waitForDeployment();
  // console.log("Manufacturer deployed to:", await manufacturer.getAddress());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
