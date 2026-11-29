// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";

interface ICreatorSupporterMinter {
    function registerAndMintProduct(uint256, uint256, string calldata, address, uint96, bytes32) external returns (uint256);
    function mintCreatorProduct(uint256, uint256) external;
}

interface IDecentNFTv02Admin {
    enum TokenKind { Product, Achievement }
    function registerToken(uint256, string calldata, TokenKind, address, uint96) external returns (uint256);
    function mintProduct(address, uint256, uint256) external;
}

/// @dev Creator wallet that re-enters the sidecar or the v0.2 collection from its ERC-1155 receive hook.
contract MockReentrantCreator is ERC1155Holder {
    ICreatorSupporterMinter public immutable minter;
    IDecentNFTv02Admin public immutable collection;
    uint8 public mode; // 0 none, 1 collection.registerToken, 2 collection.mintProduct, 3 minter.mintCreatorProduct
    bool public attempted;
    bool public reentrySucceeded;
    bytes public reentryError;

    constructor(ICreatorSupporterMinter minter_, IDecentNFTv02Admin collection_) {
        minter = minter_;
        collection = collection_;
    }

    function setMode(uint8 mode_) external { mode = mode_; attempted = false; reentrySucceeded = false; }

    function create(uint256 amount, uint256 maxSupply, bytes32 projectHash) external returns (uint256) {
        return minter.registerAndMintProduct(amount, maxSupply, "ipfs://reentrant", address(this), 100, projectHash);
    }

    function onERC1155Received(address, address, uint256 id, uint256, bytes memory)
        public
        override
        returns (bytes4)
    {
        if (mode != 0 && !attempted) {
            attempted = true;
            (address target, bytes memory data) = mode == 1
                ? (address(collection), abi.encodeCall(collection.registerToken, (0, "ipfs://hijack", IDecentNFTv02Admin.TokenKind.Achievement, address(this), 9_000)))
                : mode == 2
                    ? (address(collection), abi.encodeCall(collection.mintProduct, (address(this), id, 1)))
                    : (address(minter), abi.encodeCall(minter.mintCreatorProduct, (id, 1)));
            (bool ok, bytes memory err) = target.call(data);
            reentrySucceeded = ok;
            reentryError = err;
        }
        return this.onERC1155Received.selector;
    }
}
