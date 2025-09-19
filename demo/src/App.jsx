// App.jsx
import React, { useState, useEffect } from "react";
import { ethers } from "ethers";
import SupplyChain from "./SupplyChain.json";

const CONTRACT_ADDRESS = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const ACTION_LABELS = ["Created", "Transfer", "Checkpoint", "PriceUgetProduceByExternalLotIdpdate", "QualityCheck"];

export default function App() {
  const [account, setAccount] = useState(null);
  const [provider, setProvider] = useState(null);
  const [contract, setContract] = useState(null);
  const [chainId, setChainId] = useState(null);
  const [balanceEth, setBalanceEth] = useState("0");

  // form states
  const [role, setRole] = useState("");
  const [extId, setExtId] = useState(""); // now a string (Prisma cuid)

  const [externalLotId, setExternalLotId] = useState("");
  const [origin, setOrigin] = useState("");
  const [initialLocation, setInitialLocation] = useState("");
  const [metadata, setMetadata] = useState("");
  const [quantityKg, setQuantityKg] = useState("");

  const [produceId, setProduceId] = useState("");
  const [transferTo, setTransferTo] = useState("");
  const [transferLocation, setTransferLocation] = useState("");
  const [transferPrice, setTransferPrice] = useState("");
  const [transferStatus, setTransferStatus] = useState("0");
  const [transferNote, setTransferNote] = useState("");
  const [transferIpfs, setTransferIpfs] = useState("");

  const [cpLocation, setCpLocation] = useState("");
  const [cpNote, setCpNote] = useState("");
  const [cpIpfs, setCpIpfs] = useState("");
  const [cpPrice, setCpPrice] = useState("");
  const [cpStatus, setCpStatus] = useState("0");
  const [cpActionType, setCpActionType] = useState("2");

  // admin-register UI helpers
  const [adminRegAddress, setAdminRegAddress] = useState("");
  const [adminRegRole, setAdminRegRole] = useState("2"); // default Distributor/Trader
  const [adminRegExtId, setAdminRegExtId] = useState("");

  // read states
  const [produceInfo, setProduceInfo] = useState(null);
  const [latestCheckpoint, setLatestCheckpoint] = useState(null);

  // timeline pagination
  const [timeline, setTimeline] = useState([]);
  const [timelineCursorStart, setTimelineCursorStart] = useState(0);
  const [timelinePageSize, setTimelinePageSize] = useState(10);
  const [timelineLength, setTimelineLength] = useState(0);

  // owner produced list (paginated)
  const [ownerList, setOwnerList] = useState([]);
  const [ownerCursor, setOwnerCursor] = useState(0);
  const [ownerLimit, setOwnerLimit] = useState(20);
  const [ownerAddressInput, setOwnerAddressInput] = useState("");

  // ---------------- helpers ----------------
  const getErrorMessage = (err) => {
    console.error(err);
    return err?.reason || err?.data?.message || err?.error?.message || err?.message || "Unknown error";
  };

  const requireReady = () => {
    if (!contract) throw new Error("Contract not initialized. Connect wallet first.");
    if (!provider) throw new Error("Provider not initialized.");
    if (!account) throw new Error("Wallet not connected.");
  };

  const bnToNumber = (v) => {
    if (v === undefined || v === null) return 0;
    try {
      if (ethers.BigNumber && ethers.BigNumber.isBigNumber(v)) return v.toNumber();
    } catch (e) {
      if (v && typeof v.toNumber === "function") return v.toNumber();
    }
    return Number(v);
  };

  const safeFormatEther = (value) => {
    try {
      if (value === undefined || value === null) return "0";
      if (ethers.BigNumber && ethers.BigNumber.isBigNumber(value)) return ethers.utils.formatEther(value);
      const s = value.toString ? value.toString() : String(value);
      try {
        return ethers.utils.formatEther(s);
      } catch {
        return s;
      }
    } catch {
      return String(value);
    }
  };

  const ensureValidAddress = async (rawAddr) => {
    if (!rawAddr) throw new Error("Address required");
    const trimmed = String(rawAddr).trim();
    if (ethers.utils.isAddress(trimmed)) {
      return ethers.utils.getAddress(trimmed);
    }
    if (provider && typeof provider.resolveName === "function") {
      try {
        const resolved = await provider.resolveName(trimmed);
        if (resolved && ethers.utils.isAddress(resolved)) return ethers.utils.getAddress(resolved);
      } catch (e) {
        console.warn("ENS resolve attempt failed:", e && e.message ? e.message : e);
      }
    }
    throw new Error("Invalid address or ENS provided. Use a raw 0x... address on local networks.");
  };

  const safeEstimateGas = async (methodNameOrSig, args = []) => {
    try {
      if (contract && contract.estimateGas) {
        const maybe = contract.estimateGas[methodNameOrSig];
        if (typeof maybe === "function") return await maybe(...args);
        const simpleName = methodNameOrSig.split("(")[0];
        const maybeSimple = contract.estimateGas[simpleName];
        if (typeof maybeSimple === "function") return await maybeSimple(...args);
      }
    } catch (e) {
      console.warn("contract.estimateGas attempt failed:", e && e.message ? e.message : e);
    }

    try {
      const data = contract.interface.encodeFunctionData(methodNameOrSig, args);
      const tx = { to: CONTRACT_ADDRESS, data, from: account };
      return await provider.estimateGas(tx);
    } catch (e) {
      console.error("provider.estimateGas fallback failed:", e);
      throw e;
    }
  };

  const ensureSufficientBalance = async (estimatedGas) => {
    const bal = await provider.getBalance(account);
    const gasPrice = await provider.getGasPrice();
    const txCost = estimatedGas.mul(gasPrice);
    if (bal.lt(txCost)) {
      throw new Error(
        `Insufficient ETH. Need at least ${ethers.utils.formatEther(txCost)} ETH for gas. Current: ${ethers.utils.formatEther(bal)}`
      );
    }
  };

  // ---------------- connect wallet ----------------
  const connectWallet = async () => {
    try {
      if (!window.ethereum) throw new Error("MetaMask not detected");

      // DEBUG: inspect imported artifact
      console.log("DEBUG: imported SupplyChain artifact:", SupplyChain);
      if (!SupplyChain) {
        throw new Error("SupplyChain import is undefined/null. Check the JSON path and that the file exists in src.");
      }
      if (!SupplyChain.abi || !Array.isArray(SupplyChain.abi)) {
        throw new Error("SupplyChain.abi missing or invalid. Ensure SupplyChain.json is the compiled artifact with an 'abi' array.");
      }

      const p = new ethers.providers.Web3Provider(window.ethereum, "any");
      await p.send("eth_requestAccounts", []);
      const s = p.getSigner();
      const addr = await s.getAddress();
      setProvider(p);
      setAccount(addr);

      const network = await p.getNetwork();
      setChainId(network.chainId);

      // Try optional chain switch (non-fatal)
      if (network.chainId !== 31337) {
        try {
          await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x7a69" }] });
          const updated = await p.getNetwork();
          setChainId(updated.chainId);
        } catch (e) {
          console.warn("wallet_switchEthereumChain failed (non-fatal):", e);
        }
      }

      // Make sure ABI is valid before creating contract
      const abi = SupplyChain.abi;
      const c = new ethers.Contract(CONTRACT_ADDRESS, abi, s);
      // sanity check: contract.interface should exist
      if (!c || !c.interface) {
        console.error("Failed to create contract — contract or contract.interface is missing", c);
        throw new Error("Contract creation failed (missing interface). Check ABI & address.");
      }

      setContract(c);

      // DEBUG: print function list so we can see what's available
      try {
        console.log("Contract functions available:", Object.keys(c.interface.functions));
        // Useful: show which transferOwnership variants are present
        console.log("transferOwnership signatures:", Object.keys(c.interface.functions).filter(f => f.includes("transferOwnership")));
        console.log("registerUser signatures:", Object.keys(c.interface.functions).filter(f => f.includes("registerUser")));
      } catch (e) {
        console.warn("Error printing contract.interface functions:", e);
      }

      const bal = await p.getBalance(addr);
      setBalanceEth(ethers.utils.formatEther(bal));
      alert(`Connected ${addr}\nBalance: ${ethers.utils.formatEther(bal)} ETH\nChainId: ${network.chainId}`);
    } catch (err) {
      console.error("connectWallet failed:", err);
      alert("connectWallet failed: " + (err?.message || String(err)));
    }
  };

  // ---------------- contract actions ----------------

  // registerUser now expects uint8 role and string externalUserId
  const registerUser = async () => {
    try {
      requireReady();
      const roleNum = parseInt(role);
      if (isNaN(roleNum) || roleNum < 1 || roleNum > 4) throw new Error("Role must be 1-4");
      if (!extId || typeof extId !== "string") throw new Error("External ID (Prisma user id string) required");

      const sig = "registerUser(uint8,string)";
      const est = await safeEstimateGas(sig, [roleNum, extId]);
      await ensureSufficientBalance(est);
      const tx = await contract.registerUser(roleNum, extId, { gasLimit: est });
      await tx.wait();
      alert("Registered successfully");
    } catch (err) {
      alert("registerUser failed: " + getErrorMessage(err));
    }
  };

  // createProduce(externalLotId, origin, initialLocation, metadata, quantityUnits)
  const createProduce = async () => {
    try {
      requireReady();

      if (!origin) throw new Error("Origin required");
      if (!quantityKg || Number(quantityKg) <= 0) throw new Error("Quantity (kg) required and must be > 0");

      const qtyUnits = ethers.utils.parseUnits(String(quantityKg), 3); // BigNumber

      let gasEstimate;
      try {
        gasEstimate = await contract.estimateGas.createProduce(
          externalLotId || "",
          origin,
          initialLocation || "",
          metadata || "",
          qtyUnits
        );
      } catch (errEstimate) {
        if (typeof safeEstimateGas === "function") {
          const sig = "createProduce(string,string,string,string,uint256)";
          const est = await safeEstimateGas(sig, [externalLotId || "", origin, initialLocation || "", metadata || "", qtyUnits.toString()]);
          gasEstimate = ethers.BigNumber.from(est);
        } else {
          throw errEstimate;
        }
      }

      const gasLimit = gasEstimate.mul(110).div(100);
      await ensureSufficientBalance(gasLimit);

      const tx = await contract.createProduce(
        externalLotId || "",
        origin,
        initialLocation || "",
        metadata || "",
        qtyUnits,
        { gasLimit }
      );

      const rc = await tx.wait();

      let producedId = null;
      const ev = rc.events?.find((e) => e.event === "ProduceCreated");
      if (ev && ev.args && ev.args[0] !== undefined) {
        producedId = ev.args[0].toString();
      } else {
        for (const log of rc.logs || []) {
          try {
            const parsed = contract.interface.parseLog(log);
            if (parsed && parsed.name === "ProduceCreated") {
              producedId = parsed.args[0].toString();
              break;
            }
          } catch (parseErr) {
            // ignore
          }
        }
      }

      alert("Produce created. ID: " + (producedId ?? "(read events)"));
      return { txHash: rc.transactionHash, produceId: producedId };
    } catch (err) {
      alert("createProduce failed: " + getErrorMessage(err));
      throw err;
    }
  };

  // TRANSFER with pre-check for recipient registration
  const transferOwnership = async () => {
    try {
      requireReady();

      if (!produceId) throw new Error("produceId (or externalLotId) required");
      if (!transferTo) throw new Error("transferTo address required");

      const target = await ensureValidAddress(transferTo);

      const isRecRegistered = await contract.isRegistered(target);
      if (!isRecRegistered) {
        throw new Error(
          "Receiver not registered. Ask the receiver to call registerUser (connect as them), or use adminRegisterUser."
        );
      }

      const priceWei = transferPrice ? ethers.utils.parseEther(String(transferPrice)) : ethers.constants.Zero;
      const statusNum = Number.isNaN(parseInt(transferStatus || "0")) ? 0 : parseInt(transferStatus || "0");
      const locationArg = transferLocation || "";
      const noteArg = transferNote || "";
      const ipfsArg = transferIpfs || "";

      const transferSigs = Object.keys(contract.interface.functions).filter((f) =>
        f.startsWith("transferOwnership")
      );
      console.log("transferOwnership overloads:", transferSigs);

      const find7InputOverload = (firstType) => {
        for (const sig of transferSigs) {
          try {
            const fn = contract.interface.getFunction(sig);
            if (fn.inputs.length === 7 && fn.inputs[0].type === firstType) {
              return sig;
            }
          } catch {
            // ignore
          }
        }
        return null;
      };

      const uintSig = find7InputOverload("uint256");
      const stringSig = find7InputOverload("string");
      const ownerSig = transferSigs.find(s => s === "transferOwnership(address)");

      const estimateGasWithFallback = async (sig, args) => {
        try {
          if (contract.estimateGas && typeof contract.estimateGas[sig] === "function") {
            return await contract.estimateGas[sig](...args);
          }
        } catch (err) {
          console.warn("contract.estimateGas failed or unavailable for", sig, err);
        }
        if (typeof safeEstimateGas === "function") {
          const safeArgs = args.map(a => (ethers.BigNumber.isBigNumber(a) ? a.toString() : String(a)));
          const est = await safeEstimateGas(sig, safeArgs);
          return ethers.BigNumber.from(est);
        }
        throw new Error("Unable to estimate gas (no estimator available)");
      };

      // prefer numeric overload
      if (uintSig) {
        const pidBn = ethers.BigNumber.from(String(produceId));
        const args = [pidBn, target, locationArg, priceWei, statusNum, noteArg, ipfsArg];

        const est = await estimateGasWithFallback(uintSig, args);
        const gasLimit = est.mul(110).div(100);
        await ensureSufficientBalance(gasLimit);

        const tx = await contract[uintSig](...args, { gasLimit });
        const rc = await tx.wait();
        alert("Produce transfer successful (called produce overload with uint256).");
        return rc;
      }

      // then prefer string externalLotId overload
      if (stringSig) {
        const externalLot = String(produceId);
        const args = [externalLot, target, locationArg, priceWei, statusNum, noteArg, ipfsArg];

        const est = await estimateGasWithFallback(stringSig, args);
        const gasLimit = est.mul(110).div(100);
        await ensureSufficientBalance(gasLimit);

        const tx = await contract[stringSig](...args, { gasLimit });
        const rc = await tx.wait();
        alert("Produce transfer successful (called produce overload with externalLotId string).");
        return rc;
      }

      if (ownerSig && transferSigs.length === 1) {
        throw new Error(
          "Contract only exposes admin.transferOwnership(address). Your frontend expects the produce-transfer overload. " +
          "Options: (A) Redeploy the SupplyChain that includes the produce-transfer overload, (B) call admin.transferOwnership(address) explicitly if you intended to change contract owner."
        );
      }

      const candidate7 = transferSigs.find(sig => {
        try {
          return contract.interface.getFunction(sig).inputs.length === 7;
        } catch {
          return false;
        }
      });

      if (candidate7) {
        let args;
        try {
          args = [ethers.BigNumber.from(String(produceId)), target, locationArg, priceWei, statusNum, noteArg, ipfsArg];
          const est = await estimateGasWithFallback(candidate7, args);
          const gasLimit = est.mul(110).div(100);
          await ensureSufficientBalance(gasLimit);
          const tx = await contract[candidate7](...args, { gasLimit });
          const rc = await tx.wait();
          alert(`Produce transfer successful (called ${candidate7} with numeric first arg).`);
          return rc;
        } catch (errNum) {
          args = [String(produceId), target, locationArg, priceWei, statusNum, noteArg, ipfsArg];
          const est2 = await estimateGasWithFallback(candidate7, args);
          const gasLimit2 = est2.mul(110).div(100);
          await ensureSufficientBalance(gasLimit2);
          const tx2 = await contract[candidate7](...args, { gasLimit: gasLimit2 });
          const rc2 = await tx2.wait();
          alert(`Produce transfer successful (called ${candidate7} with string first arg).`);
          return rc2;
        }
      }

      throw new Error("No usable transferOwnership overload found in contract ABI. Check ABI & contract address.");
    } catch (err) {
      alert("transferOwnership failed: " + (err?.message || String(err)));
      console.error(err);
      throw err;
    }
  };

  // logCheckpoint(uint256,string,string,string,uint256,uint8,uint8)
  const logCheckpoint = async () => {
    try {
      requireReady();
      if (!produceId) throw new Error("produceId required");
      const priceWei = cpPrice ? ethers.utils.parseEther(cpPrice) : ethers.constants.Zero;
      const action = parseInt(cpActionType || "2");
      const statusNum = parseInt(cpStatus || "0");

      const sig = "logCheckpoint(uint256,string,string,string,uint256,uint8,uint8)";
      const est = await safeEstimateGas(sig, [produceId, cpLocation || "", cpNote || "", cpIpfs || "", priceWei, statusNum, action]);
      await ensureSufficientBalance(est);

      const tx = await contract.logCheckpoint(produceId, cpLocation || "", cpNote || "", cpIpfs || "", priceWei, statusNum, action, {
        gasLimit: est,
      });
      await tx.wait();
      alert("Checkpoint logged");
    } catch (err) {
      alert("logCheckpoint failed: " + getErrorMessage(err));
    }
  };

  // Admin register function (owner only)
  const adminRegisterUserUI = async () => {
    try {
      requireReady();
      if (!adminRegAddress) throw new Error("Admin register: address required");
      const roleNum = parseInt(adminRegRole || "2");
      if (isNaN(roleNum) || roleNum < 1 || roleNum > 4) throw new Error("Role must be 1-4");
      if (!adminRegExtId || typeof adminRegExtId !== "string") throw new Error("Admin externalId (string) required");

      const target = await ensureValidAddress(adminRegAddress);

      const sig = "adminRegisterUser(address,uint8,string)";
      const est = await safeEstimateGas(sig, [target, roleNum, adminRegExtId]);
      await ensureSufficientBalance(est);

      const tx = await contract.adminRegisterUser(target, roleNum, adminRegExtId, { gasLimit: est });
      await tx.wait();
      alert("Admin registered user: " + target);
    } catch (err) {
      alert("adminRegisterUser failed: " + getErrorMessage(err));
    }
  };

  // ---------------- read helpers ----------------
  const isNumeric = (s) => {
    if (s === null || s === undefined) return false;
    return /^\d+$/.test(String(s).trim());
  };

  // handleGetProduce will use externalLotId-read wrapper if input is non-numeric
  // handleGetProduce (robust: supports numeric produceId OR externalLotId string, with ABI fallback)
// Diagnostic handleGetProduce - drop-in replacement
const handleGetProduce = async () => {
  try {
    requireReady();
    const external = (externalLotId || produceId || "").toString().trim(); // use whichever input you prefer
    if (!external) throw new Error("externalLotId required (Prisma ProduceLot.id string)");

    console.log("Attempting to read produce by externalLotId:", external);
    const funcs = Object.keys(contract.interface.functions);

    // Prefer direct wrapper if deployed
    const wrapperGet = "getProduceByExternalLotId(string)";
    const wrapperLen = "getTimelineLengthByExternalLotId(string)";
    const wrapperRange = "getProduceTimelineRangeByExternalLotId(string,uint256,uint256)";
    const wrapperLatest = "getLatestCheckpointByExternalLotId(string)";

    let produceTuple;
    let resolvedPid;

    if (funcs.includes(wrapperGet)) {
      // Call the wrapper directly
      try {
        produceTuple = await contract.getProduceByExternalLotId(external);
        resolvedPid = produceTuple[0].toString ? produceTuple[0].toString() : String(produceTuple[0]);
      } catch (err) {
        console.error("getProduceByExternalLotId reverted:", err);
        throw new Error("getProduceByExternalLotId reverted. Check contract & externalLotId.");
      }
    } else {
      // Fallback: resolve numeric id then call getProduce
      const findSig = "findProduceByExternalLotId(string)";
      if (!funcs.includes(findSig)) {
        throw new Error("Contract ABI missing getProduceByExternalLotId and findProduceByExternalLotId. Update ABI/contract.");
      }

      let pidBn;
      try {
        pidBn = await contract.findProduceByExternalLotId(external);
      } catch (err) {
        console.error("findProduceByExternalLotId reverted:", err);
        throw new Error("findProduceByExternalLotId reverted. Check contract & externalLotId.");
      }

      // If mapping returns 0 -> no mapping present
      if (!pidBn || (pidBn && typeof pidBn.toString === "function" && pidBn.toString() === "0")) {
        throw new Error(
          "No produce found mapped to that externalLotId (findProduceByExternalLotId returned 0). " +
          "Options: (A) Create produce with that externalLotId using createProduce(...), or (B) as contract owner use adminMapExternalLotToProduce(externalLotId, produceId) to map an existing produce."
        );
      }

      resolvedPid = pidBn.toString();
      try {
        produceTuple = await contract.getProduce(resolvedPid);
      } catch (err) {
        console.error("getProduce(uint256) reverted after resolving externalLotId:", err);
        throw new Error("getProduce reverted for resolved produceId. Check that the produce exists.");
      }
    }

    // decode produce tuple into UI state (same shape as your existing code)
    const p = produceTuple;
    setProduceInfo({
      id: p[0].toString ? p[0].toString() : String(p[0]),
      owner: p[1],
      externalLotId: p[2],
      origin: p[3],
      currentLocation: p[4],
      metadata: p[5],
      quantityUnits: bnToNumber(p[6]),
      status: p[7].toString ? p[7].toString() : String(p[7]),
      active: p[8],
      createdAt: new Date(bnToNumber(p[9]) * 1000).toLocaleString(),
      updatedAt: new Date(bnToNumber(p[10]) * 1000).toLocaleString(),
      parentId: p[11] ? p[11].toString() : "0",
    });

    // timeline length
    let lenBN;
    if (funcs.includes(wrapperLen)) {
      lenBN = await contract.getTimelineLengthByExternalLotId(external);
    } else {
      // resolvedPid must be set if wrapper not present
      if (!resolvedPid) {
        // if wrapperGet existed we'd be in the other branch; this is a safety check
        throw new Error("Unable to resolve numeric produceId for timeline length.");
      }
      lenBN = await contract.getTimelineLengthByExternalLotId(resolvedPid);
    }
    setTimelineLength(bnToNumber(lenBN));

    // latest checkpoint (try wrapper otherwise numeric)
    try {
      let latest;
      if (funcs.includes(wrapperLatest)) {
        latest = await contract.getLatestCheckpointByExternalLotId(external);
      } else {
        if (!resolvedPid) throw new Error("Unable to resolve numeric produceId for latest checkpoint.");
        latest = await contract.getLatestCheckpoint(resolvedPid);
      }
      const actionIndex = bnToNumber(latest[0]);
      setLatestCheckpoint({
        action: ACTION_LABELS[actionIndex] ?? `Action(${actionIndex})`,
        actor: latest[1],
        from: latest[2],
        to: latest[3],
        location: latest[4],
        note: latest[5],
        ipfsHash: latest[6],
        price: safeFormatEther(latest[7]),
        status: latest[8].toString ? latest[8].toString() : String(latest[8]),
        timestamp: new Date(bnToNumber(latest[9]) * 1000).toLocaleString(),
      });
    } catch (e) {
      console.warn("No latest checkpoint (or failed to fetch):", e);
      setLatestCheckpoint(null);
    }

    console.log("Produce resolved by externalLotId. numericId:", resolvedPid ?? "(from wrapper)", "produce tuple:", produceTuple);
  } catch (err) {
    // Note: show friendly message but log details
    console.error("handleGetProduceByExternalLotId error:", err);
    alert("getProduce failed: " + (err?.message || String(err)));
  }
};



  // Fetch timeline page [start, end)
  // fetchTimelinePage (robust: uses wrappers if present, otherwise resolves externalLotId -> numeric id)
// Robust fetchTimelinePage - accepts numeric produceId OR externalLotId string
// Robust fetchTimelinePage - accepts numeric produceId OR externalLotId string
const fetchTimelinePage = async (startIndex = null) => {
  try {
    requireReady();
    if (!produceId) throw new Error("produceId required (numeric id OR externalLotId string)");

    const funcs = Object.keys(contract.interface.functions);
    console.debug("Contract functions available:", funcs);

    const hasNumericRange = funcs.includes("getProduceTimelineRange(uint256,uint256,uint256)") || funcs.includes("getProduceTimelineRange(uint256,uint256)");
    const hasExternalRange = funcs.includes("getProduceTimelineRangeByExternalLotId(string,uint256,uint256)") || funcs.includes("getProduceTimelineRangeByExternalLotId(string,uint256)");
    const hasExternalLen = funcs.includes("getTimelineLengthByExternalLotId(string)") || funcs.includes("getTimelineLength(string)");
    const hasFind = funcs.includes("findProduceByExternalLotId(string)");
    const hasProducesGetter = funcs.includes("produces(uint256)");

    const input = String(produceId).trim();
    const isNumericInput = /^\d+$/.test(input);
    console.debug("produceId:", input, "isNumericInput:", isNumericInput);

    // Helpers
    const zeroAddr = (typeof ethers !== "undefined" && ethers.constants && ethers.constants.AddressZero) 
      ? ethers.constants.AddressZero 
      : "0x0000000000000000000000000000000000000000";

    // Normalize numericId (as string) and numericIdBn (BigNumber) when used
    let numericIdStr = null;
    let numericIdBn = null;
    let useExternalWrapper = false;
    let externalIdToUse = null;

    // --- Decide path ---
    if (isNumericInput) {
      // prefer numeric range if available
      if (hasNumericRange) {
        numericIdStr = input;
        numericIdBn = ethers.BigNumber.from(numericIdStr);
        // sanity-check via produces getter if available
        if (hasProducesGetter) {
          const p = await contract.produces(numericIdBn);
          console.debug("produces[" + numericIdStr + "] ->", p);
          // owner may be at index 1 in tuple or p.owner when object
          const ownerAddr = (Array.isArray(p) ? p[1] : (p.owner ?? p[1])) || null;
          console.debug("ownerAddr:", ownerAddr);
          if (!ownerAddr || ownerAddr.toLowerCase() === zeroAddr.toLowerCase()) {
            alert("Produce not found on-chain for numeric id: " + numericIdStr + ".\nIf this produce should exist, run adminCreateProduceFor(...) or adminMapExternalLotToProduce(...) from the contract owner.");
            return;
          }
        } else {
          // no produces getter; we'll still try numeric call but be ready for revert
          console.debug("No produces getter available to sanity-check numeric id.");
        }
      } else if (hasExternalRange && hasProducesGetter) {
        // contract lacks numeric range; try to read produces and use its externalLotId with external wrapper
        const p = await contract.produces(input);
        console.debug("produces[" + input + "] ->", p);
        const ownerAddr = (Array.isArray(p) ? p[1] : (p.owner ?? p[1])) || null;
        if (!ownerAddr || ownerAddr.toLowerCase() === zeroAddr.toLowerCase()) {
          alert("Produce not found on-chain for numeric id: " + input + ". Admin action required to create/map this produce.");
          return;
        }
        externalIdToUse = (Array.isArray(p) ? p[2] : (p.externalLotId ?? p[2])) || "";
        if (!externalIdToUse || externalIdToUse.length === 0) {
          alert("Produce exists but has no externalLotId; admin must map an externalLotId or contract must expose numeric timeline functions.");
          return;
        }
        useExternalWrapper = true;
      } else if (hasFind && hasNumericRange) {
        // numeric-as-string resolution via find (rare)
        const pid = await contract.findProduceByExternalLotId(input);
        if (!pid || pid.toString() === "0") {
          alert("No produce mapping found for input: " + input);
          return;
        }
        numericIdStr = pid.toString();
        numericIdBn = ethers.BigNumber.from(numericIdStr);
      } else {
        alert("Contract ABI does not support queries for numeric ids in this deployment.");
        return;
      }
    } else {
      // external string input
      if (hasExternalRange) {
        externalIdToUse = input;
        useExternalWrapper = true;
      } else if (hasFind && hasNumericRange) {
        const pid = await contract.findProduceByExternalLotId(input);
        console.debug("findProduceByExternalLotId ->", pid ? pid.toString() : pid);
        if (!pid || pid.toString() === "0") {
          alert("No produce mapped for externalLotId: " + input + ". Admin must map or create the produce.");
          return;
        }
        numericIdStr = pid.toString();
        numericIdBn = ethers.BigNumber.from(numericIdStr);
      } else {
        alert("Contract ABI missing both external wrappers and findProduceByExternalLotId; cannot query timeline.");
        return;
      }
    }

    // --- Determine length safely ---
    let len;
    try {
      if (useExternalWrapper) {
        const lenBn = await contract.getTimelineLengthByExternalLotId(externalIdToUse);
        len = bnToNumber(lenBn);
        console.debug("External wrapper timeline length for", externalIdToUse, "->", len);
      } else {
        // numeric path: call numeric length if exists, else attempt string-length with numeric-as-string
        if (funcs.includes("getTimelineLength(uint256)")) {
          const lenBn = await contract.getTimelineLength(numericIdBn);
          len = bnToNumber(lenBn);
        } else if (funcs.includes("getTimelineLength(string)")) {
          const lenBn = await contract.getTimelineLength(String(numericIdStr));
          len = bnToNumber(lenBn);
        } else if (hasExternalLen && hasProducesGetter) {
          const p = await contract.produces(numericIdBn);
          const ext = (Array.isArray(p) ? p[2] : (p.externalLotId ?? p[2])) || "";
          if (!ext || ext.length === 0) {
            alert("Produce exists but lacks externalLotId; admin must map one or contract must expose numeric timeline functions.");
            return;
          }
          const lenBn = await contract.getTimelineLengthByExternalLotId(ext);
          len = bnToNumber(lenBn);
        } else {
          throw new Error("No supported timeline-length function found for numeric path.");
        }
        console.debug("Timeline length (numeric):", len);
      }
    } catch (e) {
      console.error("Failed to determine timeline length:", e);
      alert("fetchTimelinePage failed: " + (e?.error?.message || e?.message || String(e)));
      return;
    }

    setTimelineLength(len);

    // page range
    let start = startIndex !== null ? startIndex : Math.max(0, len - timelinePageSize);
    start = Math.max(0, Math.min(start, len));
    const end = Math.min(len, start + timelinePageSize);

    if (start === end) {
      setTimeline([]);
      setTimelineCursorStart(start);
      return;
    }

    // --- Fetch range ---
    let range;
    try {
      if (useExternalWrapper) {
        console.debug("Calling getProduceTimelineRangeByExternalLotId:", externalIdToUse, start, end);
        range = await contract.getProduceTimelineRangeByExternalLotId(externalIdToUse, start, end);
      } else {
        console.debug("Calling getProduceTimelineRange (numeric):", numericIdBn.toString(), start, end);
        range = await contract.getProduceTimelineRange(numericIdBn, start, end);
      }
    } catch (callErr) {
      console.error("Range call reverted:", callErr);
      alert("fetchTimelinePage failed: " + (callErr?.error?.message || callErr?.message || String(callErr)));
      return;
    }

    // unpack and set timeline
    const [actions, actors, froms, tos, locations, notes, ipfs, prices, statuses, timestamps] = range;
    const out = [];
    for (let i = 0; i < actions.length; i++) {
      const ai = bnToNumber(actions[i]);
      out.push({
        action: ACTION_LABELS[ai] ?? `Action(${ai})`,
        actor: actors[i],
        from: froms[i],
        to: tos[i],
        location: locations[i],
        note: notes[i],
        ipfs: ipfs[i],
        price: safeFormatEther(prices[i]),
        status: statuses[i].toString ? statuses[i].toString() : String(statuses[i]),
        timestamp: new Date(bnToNumber(timestamps[i]) * 1000).toLocaleString(),
      });
    }

    setTimeline(out);
    setTimelineCursorStart(start);
  } catch (err) {
    console.error("fetchTimelinePage error detail:", err);
    try {
      const debugMsg = err?.error?.message || err?.reason || err?.message || JSON.stringify(err, Object.getOwnPropertyNames(err));
      alert("fetchTimelinePage failed: " + debugMsg);
    } catch (e) {
      alert("fetchTimelinePage failed: " + String(err));
    }
  }
};











  // Get produces by owner (paginated)
  const fetchProducesByOwner = async (ownerAddr = account, cursor = 0, limit = ownerLimit) => {
    try {
      requireReady();

      const raw = (ownerAddr || account || "").toString().trim();
      if (!raw) throw new Error("No owner address provided and no connected account");

      const targetAddr = await ensureValidAddress(raw);

      const res = await contract.getProducesByOwnerPaginated(targetAddr, cursor, limit);
      const ids = res[0].map((b) => (b.toString ? b.toString() : String(b)));
      const nextCursor = bnToNumber(res[1]);

      const full = await Promise.all(
        ids.map(async (id) => {
          try {
            const p = await contract.getProduce(id);
            return {
              id: p[0].toString ? p[0].toString() : String(p[0]),
              owner: p[1],
              externalLotId: p[2],
              origin: p[3],
              currentLocation: p[4],
              metadata: p[5],
              quantityUnits: bnToNumber(p[6]),
              status: p[7].toString ? p[7].toString() : String(p[7]),
              active: p[8],
              createdAt: new Date(bnToNumber(p[9]) * 1000).toLocaleString(),
              updatedAt: new Date(bnToNumber(p[10]) * 1000).toLocaleString(),
            };
          } catch (e) {
            return { id, error: getErrorMessage(e) };
          }
        })
      );

      setOwnerList(full);
      setOwnerCursor(nextCursor);
      if (full.length === 0) alert("No items found for owner address (or cursor beyond list).");
    } catch (err) {
      const msg = err?.message || String(err);
      if (msg.includes("ENS") || msg.includes("Invalid address") || msg.includes("resolve")) {
        alert("fetchProducesByOwner failed: " + msg + "\n\nTip: use a raw 0x... address (no ENS) on local networks.");
      } else {
        alert("fetchProducesByOwner failed: " + getErrorMessage(err));
      }
    }
  };

  const clearRead = () => {
    setProduceInfo(null);
    setLatestCheckpoint(null);
    setTimeline([]);
    setTimelineLength(0);
    setOwnerList([]);
    setOwnerCursor(0);
  };

  useEffect(() => {
    if (!provider || !account) return;
    (async () => {
      const bal = await provider.getBalance(account);
      setBalanceEth(ethers.utils.formatEther(bal));
    })();
  }, [provider, account]);

  return (
    <div style={{ padding: 20, fontFamily: "Inter, Arial, sans-serif", maxWidth: 1100, margin: "0 auto" }}>
      <h1>🌾 SupplyChain UI Testbench</h1>
      <p>
        Connected: <b>{account || "not connected"}</b> | Balance: <b>{balanceEth} ETH</b> | Chain: <b>{chainId || "-"}</b>
      </p>

      <button onClick={connectWallet}>Connect Wallet</button>
      <button onClick={clearRead} style={{ marginLeft: 8 }}>
        Clear Read Data
      </button>

      <hr />

      <section style={{ marginBottom: 16 }}>
        <h3>1) Register User</h3>
        <small>Roles: 1=Farmer, 2=Trader, 3=Retailer, 4=Consumer</small>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input placeholder="Role (1-4)" value={role} onChange={(e) => setRole(e.target.value)} />
          <input placeholder="External ID (Prisma user id string)" value={extId} onChange={(e) => setExtId(e.target.value)} />
          <button onClick={registerUser}>Register</button>
        </div>

        <div style={{ marginTop: 12 }}>
          <h4>Admin: Register another user (owner only)</h4>
          <div style={{ display: "flex", gap: 8 }}>
            <input placeholder="Address" value={adminRegAddress} onChange={(e) => setAdminRegAddress(e.target.value)} style={{ flex: 2 }} />
            <input placeholder="Role (1-4)" value={adminRegRole} onChange={(e) => setAdminRegRole(e.target.value)} style={{ width: 120 }} />
            <input placeholder="ExternalId (string)" value={adminRegExtId} onChange={(e) => setAdminRegExtId(e.target.value)} style={{ width: 220 }} />
            <button onClick={adminRegisterUserUI}>Admin Register User</button>
          </div>
        </div>
      </section>

      <hr />

      <section style={{ marginBottom: 16 }}>
        <h3>2) Create Produce (Farmer)</h3>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input placeholder="External Lot ID (Prisma ProduceLot.id)" value={externalLotId} onChange={(e) => setExternalLotId(e.target.value)} style={{ flex: 1 }} />
          <input placeholder="Origin (e.g., Farm A - Field 12)" value={origin} onChange={(e) => setOrigin(e.target.value)} style={{ flex: 1 }} />
          <input placeholder="Initial Location" value={initialLocation} onChange={(e) => setInitialLocation(e.target.value)} />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input placeholder="Metadata (short / IPFS)" value={metadata} onChange={(e) => setMetadata(e.target.value)} style={{ flex: 1 }} />
          <input placeholder="Quantity (kg)" value={quantityKg} onChange={(e) => setQuantityKg(e.target.value)} style={{ width: 140 }} />
          <button onClick={createProduce}>Create Produce</button>
        </div>
      </section>

      <hr />

      <section style={{ marginBottom: 16 }}>
        <h3>3) Transfer Ownership</h3>
        <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
          <input placeholder="Produce ID or ExternalLotId" value={produceId} onChange={(e) => setProduceId(e.target.value)} />
          <input placeholder="New Owner Address" value={transferTo} onChange={(e) => setTransferTo(e.target.value)} style={{ flex: 1 }} />
          <input placeholder="New Location" value={transferLocation} onChange={(e) => setTransferLocation(e.target.value)} />
          <input placeholder="Price (ETH)" value={transferPrice} onChange={(e) => setTransferPrice(e.target.value)} style={{ width: 120 }} />
          <input placeholder="Status (uint8)" value={transferStatus} onChange={(e) => setTransferStatus(e.target.value)} style={{ width: 120 }} />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input placeholder="Note" value={transferNote} onChange={(e) => setTransferNote(e.target.value)} style={{ flex: 1 }} />
          <input placeholder="IPFS Hash (optional)" value={transferIpfs} onChange={(e) => setTransferIpfs(e.target.value)} />
          <button onClick={transferOwnership}>Transfer</button>
        </div>
      </section>

      <hr />

      <section style={{ marginBottom: 16 }}>
        <h3>4) Log Checkpoint (non-transfer)</h3>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input placeholder="Produce ID (numeric)" value={produceId} onChange={(e) => setProduceId(e.target.value)} />
          <select value={cpActionType} onChange={(e) => setCpActionType(e.target.value)}>
            <option value="2">Checkpoint</option>
            <option value="3">PriceUpdate</option>
            <option value="4">QualityCheck</option>
          </select>
          <input placeholder="Location" value={cpLocation} onChange={(e) => setCpLocation(e.target.value)} />
          <input placeholder="Price (ETH)" value={cpPrice} onChange={(e) => setCpPrice(e.target.value)} style={{ width: 120 }} />
          <input placeholder="Status (uint8)" value={cpStatus} onChange={(e) => setCpStatus(e.target.value)} style={{ width: 120 }} />
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input placeholder="Note" value={cpNote} onChange={(e) => setCpNote(e.target.value)} style={{ flex: 1 }} />
          <input placeholder="IPFS Hash" value={cpIpfs} onChange={(e) => setCpIpfs(e.target.value)} />
          <button onClick={logCheckpoint}>Log Checkpoint</button>
        </div>
      </section>

      <hr />

      <section style={{ marginBottom: 16 }}>
        <h3>5) Read Produce & Timeline</h3>
        <div style={{ display: "flex", gap: 8 }}>
          <input placeholder="Produce ID or ExternalLotId" value={produceId} onChange={(e) => setProduceId(e.target.value)} />
          <button onClick={handleGetProduce}>Get Produce Info</button>
          <button onClick={() => fetchTimelinePage(Math.max(0, timelineLength - timelinePageSize))}>Get Latest Timeline Page</button>
          <button onClick={() => fetchTimelinePage(0)}>Get Timeline from Start</button>
        </div>

        {produceInfo && (
          <div style={{ marginTop: 12, padding: 12, border: "1px solid #ddd", borderRadius: 8 }}>
            <h4>Produce #{produceInfo.id}</h4>
            <div><b>Owner:</b> {produceInfo.owner}</div>
            <div><b>External Lot ID:</b> {produceInfo.externalLotId}</div>
            <div><b>Origin:</b> {produceInfo.origin}</div>
            <div><b>Current Location:</b> {produceInfo.currentLocation}</div>
            <div><b>Metadata:</b> {produceInfo.metadata}</div>
            <div><b>Quantity (units):</b> {produceInfo.quantityUnits} (kg * 1000)</div>
            <div><b>Status:</b> {produceInfo.status}</div>
            <div><b>Active:</b> {produceInfo.active ? "yes" : "no"}</div>
            <div><b>Created:</b> {produceInfo.createdAt}</div>
            <div><b>Updated:</b> {produceInfo.updatedAt}</div>
            <div><b>Parent ID:</b> {produceInfo.parentId}</div>
          </div>
        )}

        {latestCheckpoint && (
          <div style={{ marginTop: 12, padding: 12, border: "1px dashed #aaa", borderRadius: 8 }}>
            <h4>Latest Checkpoint</h4>
            <div><b>Action:</b> {latestCheckpoint.action}</div>
            <div><b>Actor:</b> {latestCheckpoint.actor}</div>
            <div><b>From:</b> {latestCheckpoint.from}</div>
            <div><b>To:</b> {latestCheckpoint.to}</div>
            <div><b>Location:</b> {latestCheckpoint.location}</div>
            <div><b>Note:</b> {latestCheckpoint.note}</div>
            <div><b>IPFS:</b> {latestCheckpoint.ipfsHash}</div>
            <div><b>Price (ETH):</b> {latestCheckpoint.price}</div>
            <div><b>Time:</b> {latestCheckpoint.timestamp}</div>
          </div>
        )}

        {/* <div style={{ marginTop: 12 }}>
          <h4>Timeline (showing {timeline.length} / {timelineLength})</h4>
          <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
            <button onClick={() => fetchTimelinePage(Math.max(0, timelineCursorStart - timelinePageSize))}>Prev</button>
            <button onClick={() => fetchTimelinePage(timelineCursorStart + timelinePageSize)}>Next</button>
            <span>Page size: </span>
            <input value={timelinePageSize} onChange={(e) => setTimelinePageSize(parseInt(e.target.value || "10"))} style={{ width: 60 }} />
          </div>

          <ol>
            {timeline.map((t, idx) => (
              <li key={idx} style={{ marginBottom: 8 }}>
                <div><b>{t.action}</b> — {t.timestamp}</div>
                <div>Actor: {t.actor}</div>
                <div>From → To: {t.from} → {t.to}</div>
                <div>Location: {t.location}</div>
                <div>Price (ETH): {t.price}</div>
                <div>Note: {t.note}</div>
                {t.ipfs && <div>IPFS: <a href={`https://ipfs.io/ipfs/${t.ipfs}`} target="_blank" rel="noreferrer">{t.ipfs}</a></div>}
              </li>
            ))}
          </ol>
        </div> */}
      </section>

      <hr />

      <section style={{ marginBottom: 16 }}>
        <h3>6) Owner's Produce List (paginated)</h3>
        <div style={{ display: "flex", gap: 8 }}>
          <input placeholder="Owner address (empty = connected account)" value={ownerAddressInput} onChange={(e) => setOwnerAddressInput(e.target.value)} />
          <button onClick={() => fetchProducesByOwner(ownerAddressInput || account, 0, ownerLimit)}>Fetch Produces</button>
        </div>
        <div style={{ marginTop: 8 }}>
          <div>Cursor: {ownerCursor}</div>
          <div>
            Items:
            {ownerList.length === 0 ? (
              " (none)"
            ) : (
              <ul>
                {ownerList.map((it, idx) => (
                  <li key={it.id ?? idx}>
                    {it.error ? `#${it.id} — error: ${it.error}` : `#${it.id} — owner: ${it.owner} — origin: ${it.origin} — location: ${it.currentLocation} — qty(units): ${it.quantityUnits}`}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <hr />

      <small style={{ color: "#666" }}>
        Notes: Quantity stored on-chain as integer units = kg * 1000. Price fields accept ETH decimal input (converted to wei on-chain). Strings stored on-chain (metadata / ipfs) cost gas. For production scale, index events off-chain (The Graph) and avoid large on-chain scans.
      </small>
    </div>
  );
}
