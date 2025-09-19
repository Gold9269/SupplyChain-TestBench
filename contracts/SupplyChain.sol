// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/// @title AgriTrace - Roles + Produce tracking compatible with Prisma DB (Farmer/Trader/Retailer/Consumer)
/// @notice Designed to map on-chain produceIds <-> off-chain Prisma ProduceLot.id and to map on-chain addresses <-> Prisma User.id
///
/// Integration guidance:
///  - Register users on-chain using registerUser(role, externalUserIdString)
///    externalUserIdString should be the Prisma `User.id` (cuid). The contract stores the string and a hashed index (keccak256).
///  - When creating produce from the app, send createProduce(externalLotIdString, origin, initialLocation, metadata, quantityUnits).
///    quantityUnits = kg * 1000 (i.e., 3 decimal fixed point). E.g. 1.234 kg => 1234
///
contract Admin {
    address public owner;
    bool public paused;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event Paused(address indexed account);
    event Unpaused(address indexed account);

    constructor() {
        owner = msg.sender;
        paused = false;
        emit OwnershipTransferred(address(0), owner);
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Admin: caller is not owner");
        _;
    }

    modifier whenNotPaused() {
        require(!paused, "Admin: paused");
        _;
    }

    modifier whenPaused() {
        require(paused, "Admin: not paused");
        _;
    }

    function getTimelineLength(address newOwner) public onlyOwner() {
        require(newOwner != address(0), "Admin: new owner zero");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function pause() external onlyOwner whenNotPaused {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner whenPaused {
        paused = false;
        emit Unpaused(msg.sender);
    }
}

/// Roles contract: holds user role, banned flag, and externalUserId -> string (Prisma user id)
contract Roles is Admin {
    enum Role { None, Farmer, Trader, Retailer, Consumer }

    mapping(address => Role) public roleOf;
    /// externalUserId as string (Prisma cuid)
    mapping(address => string) public externalIdOf;
    /// hashed index for quick lookups (keccak256(externalUserId) => address)
    mapping(bytes32 => address) public externalHashToAddr;
    mapping(address => bool) public banned;

    event UserRegistered(address indexed user, uint8 role, string externalId, uint256 timestamp);
    event UserUpdated(address indexed user, uint8 role, string externalId, uint256 timestamp);
    event UserBanned(address indexed user, bool banned, uint256 timestamp);

    modifier onlyRole(Role r) {
        require(roleOf[msg.sender] == r, "Roles: caller not required role");
        _;
    }

    function registerUser(uint8 role, string calldata externalUserId) external whenNotPaused {
        require(!banned[msg.sender], "Roles: user banned");
        require(role >= 1 && role <= 4, "Roles: invalid role");
        require(roleOf[msg.sender] == Role.None, "Roles: already registered");

        roleOf[msg.sender] = Role(role);
        externalIdOf[msg.sender] = externalUserId;
        externalHashToAddr[keccak256(abi.encodePacked(externalUserId))] = msg.sender;

        emit UserRegistered(msg.sender, role, externalUserId, block.timestamp);
    }

    function adminRegisterUser(address user, uint8 role, string calldata externalUserId) external onlyOwner {
        require(user != address(0), "Roles: zero address");
        require(!banned[user], "Roles: user banned");
        require(role >= 1 && role <= 4, "Roles: invalid role");

        roleOf[user] = Role(role);
        externalIdOf[user] = externalUserId;
        externalHashToAddr[keccak256(abi.encodePacked(externalUserId))] = user;

        emit UserRegistered(user, role, externalUserId, block.timestamp);
    }

    function updateUser(uint8 newRole, string calldata newExternalUserId) external whenNotPaused {
        require(roleOf[msg.sender] != Role.None, "Roles: not registered");
        require(newRole >= 1 && newRole <= 4, "Roles: invalid role");
        // remove old hash index if present
        bytes32 oldHash = keccak256(abi.encodePacked(externalIdOf[msg.sender]));
        if (externalHashToAddr[oldHash] == msg.sender) {
            delete externalHashToAddr[oldHash];
        }

        roleOf[msg.sender] = Role(newRole);
        externalIdOf[msg.sender] = newExternalUserId;
        externalHashToAddr[keccak256(abi.encodePacked(newExternalUserId))] = msg.sender;

        emit UserUpdated(msg.sender, newRole, newExternalUserId, block.timestamp);
    }

    function adminUpdateUser(address user, uint8 newRole, string calldata newExternalUserId) external onlyOwner {
        require(user != address(0), "Roles: zero address");
        require(newRole >= 1 && newRole <= 4, "Roles: invalid role");

        bytes32 oldHash = keccak256(abi.encodePacked(externalIdOf[user]));
        if (externalHashToAddr[oldHash] == user) {
            delete externalHashToAddr[oldHash];
        }

        roleOf[user] = Role(newRole);
        externalIdOf[user] = newExternalUserId;
        externalHashToAddr[keccak256(abi.encodePacked(newExternalUserId))] = user;

        emit UserUpdated(user, newRole, newExternalUserId, block.timestamp);
    }

    function adminSetBanned(address user, bool isBanned) external onlyOwner {
        banned[user] = isBanned;
        emit UserBanned(user, isBanned, block.timestamp);
    }

    /* helpers */

    function isRegistered(address user) public view returns (bool) {
        return roleOf[user] != Role.None && !banned[user];
    }

    function getRole(address user) public view returns (uint8) {
        return uint8(roleOf[user]);
    }

    function getExternalId(address user) public view returns (string memory) {
        return externalIdOf[user];
    }

    function resolveAddressFromExternalId(string calldata externalUserId) external view returns (address) {
        return externalHashToAddr[keccak256(abi.encodePacked(externalUserId))];
    }
}

/// SupplyChain extended for your four portals and Prisma integration
contract SupplyChain is Roles {
    uint256 public nextProduceId = 1;

    enum Action { Created, Transfer, Checkpoint, PriceUpdate, QualityCheck }

    struct Produce {
        uint256 id;
        address owner;
        string externalLotId;        // Prisma ProduceLot.id (cuid) - optional but useful
        string origin;
        string currentLocation;
        string metadata;
        uint256 quantityUnits;      // integer units: kg * 1000 (i.e., 3 decimal precision). E.g. 1.234 kg => 1234
        uint8 status;
        bool active;
        uint256 createdAt;
        uint256 updatedAt;
        uint256 parentId;           // 0 if none
    }

    struct Checkpoint {
        Action action;
        address actor;
        address from;
        address to;
        string location;
        string note;
        string ipfsHash;
        uint256 price;     // price per unit (in smallest currency unit you choose)
        uint8 status;
        uint256 timestamp;
    }

    mapping(uint256 => Produce) public produces;
    mapping(uint256 => Checkpoint[]) private checkpoints;
    mapping(address => uint256[]) private ownerProduces;
    mapping(bytes32 => uint256) public externalLotHashToProduce; // keccak256(externalLotId) -> produceId

    event ProduceCreated(uint256 indexed produceId, address indexed creator, string externalLotId, string origin, string metadata, uint256 quantityUnits, uint256 timestamp);
    event OwnershipTransferred(
        uint256 indexed produceId,
        address indexed from,
        address indexed to,
        uint256 price,
        string location,
        uint8 status,
        string note,
        string ipfsHash,
        uint256 timestamp
    );
    event CheckpointLogged(uint256 indexed produceId, address indexed actor, string location, uint256 price, uint8 status, string note, string ipfsHash, uint256 timestamp);
    event ProduceMetadataUpdated(uint256 indexed produceId, string metadata, uint256 timestamp);
    event ProduceDisabled(uint256 indexed produceId, bool disabled, uint256 timestamp);
    event QualityChecked(uint256 indexed produceId, address indexed lab, uint256 moistureUnits, uint256 foreignMatterUnits, uint8 grade, string ipfsHash, uint256 timestamp);
    event ProduceSplit(uint256 indexed parentId, uint256 indexed childId, uint256 childQuantityUnits, uint256 timestamp);

    modifier onlyExisting(uint256 produceId) {
        require(produces[produceId].owner != address(0), "SupplyChain: produce not found");
        _; 
    }

    /* ---------------- CREATE ---------------- */

    /// @notice Farmers create produce. quantityUnits = kg * 1000
    function createProduce(
        string calldata externalLotId,
        string calldata origin,
        string calldata initialLocation,
        string calldata metadata,
        uint256 quantityUnits
    ) external whenNotPaused returns (uint256) {
        require(!banned[msg.sender], "SupplyChain: caller banned");
        require(getRole(msg.sender) == uint8(Role.Farmer), "SupplyChain: only farmer");
        require(quantityUnits > 0, "SupplyChain: zero quantity");

        uint256 pid = nextProduceId++;
        produces[pid] = Produce({
            id: pid,
            owner: msg.sender,
            externalLotId: externalLotId,
            origin: origin,
            currentLocation: initialLocation,
            metadata: metadata,
            quantityUnits: quantityUnits,
            status: 0,
            active: true,
            createdAt: block.timestamp,
            updatedAt: block.timestamp,
            parentId: 0
        });

        ownerProduces[msg.sender].push(pid);

        checkpoints[pid].push(Checkpoint({
            action: Action.Created,
            actor: msg.sender,
            from: address(0),
            to: msg.sender,
            location: initialLocation,
            note: metadata,
            ipfsHash: "",
            price: 0,
            status: 0,
            timestamp: block.timestamp
        }));

        if (bytes(externalLotId).length > 0) {
            externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))] = pid;
        }

        emit ProduceCreated(pid, msg.sender, externalLotId, origin, metadata, quantityUnits, block.timestamp);
        return pid;
    }

    /// Admin can create produce for any owner (useful for migration/import from DB)
    function adminCreateProduceFor(
        address ownerAddr,
        string calldata externalLotId,
        string calldata origin,
        string calldata initialLocation,
        string calldata metadata,
        uint256 quantityUnits,
        uint8 status,
        uint256 createdAt
    ) external onlyOwner returns (uint256) {
        require(ownerAddr != address(0), "SupplyChain: zero owner");
        require(quantityUnits > 0, "SupplyChain: zero quantity");
        uint256 pid = nextProduceId++;
        produces[pid] = Produce({
            id: pid,
            owner: ownerAddr,
            externalLotId: externalLotId,
            origin: origin,
            currentLocation: initialLocation,
            metadata: metadata,
            quantityUnits: quantityUnits,
            status: status,
            active: true,
            createdAt: createdAt == 0 ? block.timestamp : createdAt,
            updatedAt: block.timestamp,
            parentId: 0
        });
        ownerProduces[ownerAddr].push(pid);
        checkpoints[pid].push(Checkpoint({
            action: Action.Created,
            actor: ownerAddr,
            from: address(0),
            to: ownerAddr,
            location: initialLocation,
            note: metadata,
            ipfsHash: "",
            price: 0,
            status: status,
            timestamp: produces[pid].createdAt
        }));

        if (bytes(externalLotId).length > 0) {
            externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))] = pid;
        }

        emit ProduceCreated(pid, ownerAddr, externalLotId, origin, metadata, quantityUnits, produces[pid].createdAt);
        return pid;
    }

    /* ---------------- TRANSFER ---------------- */

    /// Internal function: allowed transfer rules (Farmer->Trader, Trader->Trader/Retailer, Retailer->Consumer)
    function _allowedTransfer(address fromAddr, address toAddr) internal view returns (bool) {
        Role fromRole = roleOf[fromAddr];
        Role toRole = roleOf[toAddr];

        if (fromRole == Role.Farmer) {
            return (toRole == Role.Trader);
        } else if (fromRole == Role.Trader) {
            return (toRole == Role.Trader || toRole == Role.Retailer);
        } else if (fromRole == Role.Retailer) {
            return (toRole == Role.Consumer);
        }
        // default deny
        return false;
    }

    /// Transfer produce ownership using externalLotId (Prisma ProduceLot.id) instead of numeric produceId.
    /// price is per unit (use consistent off-chain currency/unit)
    function transferOwnership(
        string calldata externalLotId,
        address to,
        string calldata newLocation,
        uint256 price,
        uint8 status,
        string calldata note,
        string calldata ipfsHash
    ) external whenNotPaused {
        require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        uint256 produceId = externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
        require(produceId != 0, "SupplyChain: produce not found");
        require(produces[produceId].owner != address(0), "SupplyChain: produce not found");

        Produce storage p = produces[produceId];
        require(p.owner == msg.sender, "SupplyChain: not owner");
        require(isRegistered(to), "SupplyChain: receiver not registered");
        require(!banned[to], "SupplyChain: receiver banned");
        require(_allowedTransfer(msg.sender, to), "SupplyChain: transfer not allowed by role rules");

        address prev = p.owner;
        p.owner = to;
        p.currentLocation = newLocation;
        p.status = status;
        p.updatedAt = block.timestamp;

        ownerProduces[to].push(produceId);

        checkpoints[produceId].push(Checkpoint({
            action: Action.Transfer,
            actor: msg.sender,
            from: prev,
            to: to,
            location: newLocation,
            note: note,
            ipfsHash: ipfsHash,
            price: price,
            status: status,
            timestamp: block.timestamp
        }));

        emit OwnershipTransferred(produceId, prev, to, price, newLocation, status, note, ipfsHash, block.timestamp);
    }

    /* ---------------- CHECKPOINT ---------------- */

    /// Log arbitrary checkpoint (any registered actor)
    function logCheckpoint(
        uint256 produceId,
        string calldata location,
        string calldata note,
        string calldata ipfsHash,
        uint256 price,
        uint8 status,
        Action actionType
    ) external whenNotPaused onlyExisting(produceId) {
        require(isRegistered(msg.sender), "SupplyChain: caller not registered");
        Produce storage p = produces[produceId];

        checkpoints[produceId].push(Checkpoint({
            action: actionType,
            actor: msg.sender,
            from: p.owner,
            to: p.owner,
            location: location,
            note: note,
            ipfsHash: ipfsHash,
            price: price,
            status: status,
            timestamp: block.timestamp
        }));

        p.currentLocation = location;
        p.status = status;
        p.updatedAt = block.timestamp;

        emit CheckpointLogged(produceId, msg.sender, location, price, status, note, ipfsHash, block.timestamp);
    }

    /* ---------------- QUALITY ---------------- */

    /// Record a quality test. Called by traders/retailers/owner (labs could be modeled as addresses too).
    /// moistureUnits & foreignMatterUnits are scaled the same as quantity if you want decimals; otherwise use ppm etc.
    function recordQualityTest(
        uint256 produceId,
        uint256 moistureUnits,
        uint256 foreignMatterUnits,
        uint8 grade,
        string calldata ipfsHash,
        string calldata note
    ) external whenNotPaused onlyExisting(produceId) {
        require(isRegistered(msg.sender), "SupplyChain: caller not registered");
        Role r = roleOf[msg.sender];
        require(r == Role.Trader || r == Role.Retailer || msg.sender == owner, "SupplyChain: only trader/retailer/owner can record quality");

        Produce storage p = produces[produceId];

        checkpoints[produceId].push(Checkpoint({
            action: Action.QualityCheck,
            actor: msg.sender,
            from: p.owner,
            to: p.owner,
            location: p.currentLocation,
            note: note,
            ipfsHash: ipfsHash,
            price: 0,
            status: grade,
            timestamp: block.timestamp
        }));

        p.status = grade;
        p.updatedAt = block.timestamp;

        emit QualityChecked(produceId, msg.sender, moistureUnits, foreignMatterUnits, grade, ipfsHash, block.timestamp);
    }

    /* ---------------- SPLIT / MERGE (basic) ---------------- */

    /// Split a produce into a new child produce (owner remains the same). Caller must be owner.
    /// childQuantityUnits must be <= parent.quantityUnits. Parent quantity is reduced.
    function splitProduce(
        uint256 produceId,
        string calldata childExternalLotId,
        uint256 childQuantityUnits,
        string calldata childMetadata
    ) external whenNotPaused onlyExisting(produceId) returns (uint256) {
        Produce storage parent = produces[produceId];
        require(parent.owner == msg.sender, "SupplyChain: not owner");
        require(childQuantityUnits > 0 && childQuantityUnits <= parent.quantityUnits, "SupplyChain: invalid child quantity");

        // reduce parent quantity (if you want to track splits this way)
        parent.quantityUnits = parent.quantityUnits - childQuantityUnits;
        parent.updatedAt = block.timestamp;

        uint256 childId = nextProduceId++;
        produces[childId] = Produce({
            id: childId,
            owner: msg.sender,
            externalLotId: childExternalLotId,
            origin: parent.origin,
            currentLocation: parent.currentLocation,
            metadata: childMetadata,
            quantityUnits: childQuantityUnits,
            status: parent.status,
            active: true,
            createdAt: block.timestamp,
            updatedAt: block.timestamp,
            parentId: produceId
        });

        ownerProduces[msg.sender].push(childId);
        if (bytes(childExternalLotId).length > 0) {
            externalLotHashToProduce[keccak256(abi.encodePacked(childExternalLotId))] = childId;
        }

        checkpoints[childId].push(Checkpoint({
            action: Action.Created,
            actor: msg.sender,
            from: parent.owner,
            to: msg.sender,
            location: parent.currentLocation,
            note: childMetadata,
            ipfsHash: "",
            price: 0,
            status: parent.status,
            timestamp: block.timestamp
        }));

        emit ProduceSplit(produceId, childId, childQuantityUnits, block.timestamp);
        return childId;
    }

    /* ---------------- METADATA ---------------- */

    function updateProduceMetadata(uint256 produceId, string calldata metadata) external whenNotPaused onlyExisting(produceId) {
        Produce storage p = produces[produceId];
        require(msg.sender == p.owner || msg.sender == owner, "SupplyChain: not authorized");
        p.metadata = metadata;
        p.updatedAt = block.timestamp;
        emit ProduceMetadataUpdated(produceId, metadata, block.timestamp);
    }

    function adminSetProduceActive(uint256 produceId, bool activeFlag) external onlyOwner onlyExisting(produceId) {
        produces[produceId].active = activeFlag;
        emit ProduceDisabled(produceId, !activeFlag, block.timestamp);
    }

    /* ---------------- VIEWS / PAGINATION ---------------- */

    function getProduce(uint256 produceId) external view onlyExisting(produceId) returns (
        uint256 id,
        address ownerAddr,
        string memory externalLotId,
        string memory origin,
        string memory currentLocation,
        string memory metadata,
        uint256 quantityUnits,
        uint8 status,
        bool active,
        uint256 createdAt,
        uint256 updatedAt,
        uint256 parentId
    ) {
        Produce storage p = produces[produceId];
        return (p.id, p.owner, p.externalLotId, p.origin, p.currentLocation, p.metadata, p.quantityUnits, p.status, p.active, p.createdAt, p.updatedAt, p.parentId);
    }

    /// NEW: wrapper that accepts externalLotId (Prisma ProduceLot.id) and returns the same fields as getProduce(uint256)
    function getProduceByExternalLotId(string calldata externalLotId) external view returns (
        uint256 id,
        address ownerAddr,
        string memory _externalLotId,
        string memory origin,
        string memory currentLocation,
        string memory metadata,
        uint256 quantityUnits,
        uint8 status,
        bool active,
        uint256 createdAt,
        uint256 updatedAt,
        uint256 parentId
    ) {
        require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        uint256 produceId = externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
        require(produceId != 0 && produces[produceId].owner != address(0), "SupplyChain: produce not found");

        Produce storage p = produces[produceId];
        return (p.id, p.owner, p.externalLotId, p.origin, p.currentLocation, p.metadata, p.quantityUnits, p.status, p.active, p.createdAt, p.updatedAt, p.parentId);
    }

    function getTimelineLength(string calldata externalLotId) external view  returns (uint256) {
       // require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        uint256 produceId = externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
        return checkpoints[produceId].length;
    }

    /// NEW: wrapper that accepts externalLotId and returns timeline length
    function getTimelineLengthByExternalLotId(string calldata externalLotId) external view returns (uint256) {
        require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        uint256 produceId = externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
        require(produceId != 0 && produces[produceId].owner != address(0), "SupplyChain: produce not found");
        return checkpoints[produceId].length;
    }

    // returns arrays of checkpoint fields for the requested range [start, end)
    function getProduceTimelineRange(uint256 produceId, uint256 start, uint256 end) external view onlyExisting(produceId)
        returns (
            uint8[] memory actions,
            address[] memory actors,
            address[] memory froms,
            address[] memory tos,
            string[] memory locations,
            string[] memory notes,
            string[] memory ipfsHashes,
            uint256[] memory prices,
            uint8[] memory statuses,
            uint256[] memory timestamps
        )
    {
        uint256 len = checkpoints[produceId].length;
        require(start <= end && end <= len, "SupplyChain: invalid range");
        uint256 outLen = end - start;

        if (outLen == 0) {
            actions = new uint8[](0);
            actors = new address[](0);
            froms = new address[](0);
            tos = new address[](0);
            locations = new string[](0);
            notes = new string[](0);
            ipfsHashes = new string[](0);
            prices = new uint256[](0);
            statuses = new uint8[](0);
            timestamps = new uint256[](0);
            return (actions, actors, froms, tos, locations, notes, ipfsHashes, prices, statuses, timestamps);
        }

        actions = new uint8[](outLen);
        actors = new address[](outLen);
        froms = new address[](outLen);
        tos = new address[](outLen);
        locations = new string[](outLen);
        notes = new string[](outLen);
        ipfsHashes = new string[](outLen);
        prices = new uint256[](outLen);
        statuses = new uint8[](outLen);
        timestamps = new uint256[](outLen);

        for (uint256 i = start; i < end; i++) {
            uint256 idx = i - start;
            Checkpoint storage c = checkpoints[produceId][i];
            actions[idx] = uint8(c.action);
            actors[idx] = c.actor;
            froms[idx] = c.from;
            tos[idx] = c.to;
            locations[idx] = c.location;
            notes[idx] = c.note;
            ipfsHashes[idx] = c.ipfsHash;
            prices[idx] = c.price;
            statuses[idx] = c.status;
            timestamps[idx] = c.timestamp;
        }

        return (actions, actors, froms, tos, locations, notes, ipfsHashes, prices, statuses, timestamps);
    }

    /// NEW: wrapper that accepts externalLotId and returns the same timeline arrays
    function getProduceTimelineRangeByExternalLotId(string calldata externalLotId, uint256 start, uint256 end) external view
        returns (
            uint8[] memory actions,
            address[] memory actors,
            address[] memory froms,
            address[] memory tos,
            string[] memory locations,
            string[] memory notes,
            string[] memory ipfsHashes,
            uint256[] memory prices,
            uint8[] memory statuses,
            uint256[] memory timestamps
        )
    {
        require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        uint256 produceId = externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
        require(produceId != 0 && produces[produceId].owner != address(0), "SupplyChain: produce not found");

        uint256 len = checkpoints[produceId].length;
        require(start <= end && end <= len, "SupplyChain: invalid range");
        uint256 outLen = end - start;

        if (outLen == 0) {
            actions = new uint8[](0);
            actors = new address[](0);
            froms = new address[](0);
            tos = new address[](0);
            locations = new string[](0);
            notes = new string[](0);
            ipfsHashes = new string[](0);
            prices = new uint256[](0);
            statuses = new uint8[](0);
            timestamps = new uint256[](0);
            return (actions, actors, froms, tos, locations, notes, ipfsHashes, prices, statuses, timestamps);
        }

        actions = new uint8[](outLen);
        actors = new address[](outLen);
        froms = new address[](outLen);
        tos = new address[](outLen);
        locations = new string[](outLen);
        notes = new string[](outLen);
        ipfsHashes = new string[](outLen);
        prices = new uint256[](outLen);
        statuses = new uint8[](outLen);
        timestamps = new uint256[](outLen);

        for (uint256 i = start; i < end; i++) {
            uint256 idx = i - start;
            Checkpoint storage c = checkpoints[produceId][i];
            actions[idx] = uint8(c.action);
            actors[idx] = c.actor;
            froms[idx] = c.from;
            tos[idx] = c.to;
            locations[idx] = c.location;
            notes[idx] = c.note;
            ipfsHashes[idx] = c.ipfsHash;
            prices[idx] = c.price;
            statuses[idx] = c.status;
            timestamps[idx] = c.timestamp;
        }

        return (actions, actors, froms, tos, locations, notes, ipfsHashes, prices, statuses, timestamps);
    }

    function getLatestCheckpoint(uint256 produceId) external view onlyExisting(produceId)
        returns (
            uint8 action,
            address actor,
            address from,
            address to,
            string memory location,
            string memory note,
            string memory ipfsHash,
            uint256 price,
            uint8 status,
            uint256 timestamp
        )
    {
        uint256 len = checkpoints[produceId].length;
        require(len > 0, "SupplyChain: no checkpoints");
        Checkpoint storage c = checkpoints[produceId][len - 1];
        return (uint8(c.action), c.actor, c.from, c.to, c.location, c.note, c.ipfsHash, c.price, c.status, c.timestamp);
    }

    /// NEW: wrapper that accepts externalLotId and returns the latest checkpoint fields
    function getLatestCheckpointByExternalLotId(string calldata externalLotId) external view
        returns (
            uint8 action,
            address actor,
            address from,
            address to,
            string memory location,
            string memory note,
            string memory ipfsHash,
            uint256 price,
            uint8 status,
            uint256 timestamp
        )
    {
        require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        uint256 produceId = externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
        require(produceId != 0 && produces[produceId].owner != address(0), "SupplyChain: produce not found");

        uint256 len = checkpoints[produceId].length;
        require(len > 0, "SupplyChain: no checkpoints");
        Checkpoint storage c = checkpoints[produceId][len - 1];
        return (uint8(c.action), c.actor, c.from, c.to, c.location, c.note, c.ipfsHash, c.price, c.status, c.timestamp);
    }

    function getProducesByOwnerPaginated(
        address ownerAddr,
        uint256 cursor,
        uint256 limit
    ) external view returns (uint256[] memory items, uint256 nextCursor) {
        uint256[] storage list = ownerProduces[ownerAddr];
        uint256 total = list.length;

        if (limit == 0 || cursor >= total) {
            return (new uint256[](0), 0);
        }

        uint256 end = cursor + limit;
        if (end > total) end = total;
        uint256 outLen = end - cursor;

        items = new uint256[](outLen);
        for (uint256 i = 0; i < outLen; i++) {
            items[i] = list[cursor + i];
        }

        nextCursor = end < total ? end : 0;
    }

    /// Lookup produceId by externalLotId (Prisma ProduceLot.id)
    function findProduceByExternalLotId(string calldata externalLotId) external view returns (uint256) {
        if (bytes(externalLotId).length == 0) return 0;
        return externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))];
    }

    function totalProduces() external view returns (uint256) {
        return nextProduceId - 1;
    }

    /* ---------------- ADMIN HELPERS ---------------- */

    /// Admin can map an externalLotId to an existing produceId (useful if produce was created off-chain)
    function adminMapExternalLotToProduce(string calldata externalLotId, uint256 produceId) external onlyOwner onlyExisting(produceId) {
        require(bytes(externalLotId).length > 0, "SupplyChain: empty externalLotId");
        externalLotHashToProduce[keccak256(abi.encodePacked(externalLotId))] = produceId;
        produces[produceId].externalLotId = externalLotId;
    }
}
