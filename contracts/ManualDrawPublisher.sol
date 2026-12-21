// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice PLAN B test contract for OWNER-published manual draw results.
/// Draw records intentionally omit draw mode and publisher address fields.
contract ManualDrawPublisher {
    address private immutable owner;

    struct DrawRecord {
        string brandName;
        uint256 round;
        uint8[6] mainNumbers;
        uint8 specialNumber;
        string chineseDescription;
        uint64 publishedAt;
        bool exists;
    }

    mapping(uint256 => DrawRecord) private records;

    event DrawPublished(
        string brandName,
        uint256 indexed round,
        uint8[6] mainNumbers,
        uint8 specialNumber,
        string chineseDescription,
        uint64 publishedAt
    );

    error NotOwner();
    error InvalidNumbers();
    error RoundAlreadyPublished();
    error InvalidBrand();

    constructor() { owner = msg.sender; }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    function publishDraw(
        string calldata brandName,
        uint256 round,
        uint8[6] calldata mainNumbers,
        uint8 specialNumber,
        string calldata chineseDescription
    ) external onlyOwner {
        if (bytes(brandName).length == 0 || bytes(brandName).length > 48) revert InvalidBrand();
        if (records[round].exists) revert RoundAlreadyPublished();
        bool[50] memory seen;
        for (uint256 i; i < 6; ++i) {
            uint8 n = mainNumbers[i];
            if (n == 0 || n > 49 || seen[n]) revert InvalidNumbers();
            seen[n] = true;
        }
        if (specialNumber == 0 || specialNumber > 49 || seen[specialNumber]) revert InvalidNumbers();
        uint64 timestamp = uint64(block.timestamp);
        records[round] = DrawRecord(brandName, round, mainNumbers, specialNumber, chineseDescription, timestamp, true);
        emit DrawPublished(brandName, round, mainNumbers, specialNumber, chineseDescription, timestamp);
    }

    function getDraw(uint256 round) external view returns (DrawRecord memory) {
        return records[round];
    }
}
