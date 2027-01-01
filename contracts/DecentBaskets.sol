// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import "@openzeppelin/contracts/token/common/ERC2981.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/utils/Pausable.sol";
import "@openzeppelin/contracts/utils/introspection/ERC165Checker.sol";

/// Prototype: each bearer NFT represents one immutable, fully deposited set of Base assets.
contract DecentBaskets is ERC721, ERC2981, ERC721Holder, ERC1155Holder, Ownable, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;
    using ERC165Checker for address;

    enum Kind { ERC20, ERC721, ERC1155 }
    struct Asset { Kind kind; address token; uint256 id; uint256 amount; }
    struct Offer { address seller; uint256 price; }

    IERC20 public immutable usdc;
    address public immutable agency;
    uint256 public nextId = 1;
    mapping(uint256 => Asset[]) private packed;
    mapping(uint256 => string) private metadata;
    mapping(uint256 => Offer) public offers;
    mapping(uint256 => bool) public transferred;
    mapping(address => uint256) public reserved20;
    mapping(address => mapping(uint256 => bool)) public reserved721;
    mapping(address => mapping(uint256 => uint256)) public reserved1155;

    event Packed(uint256 indexed basket, address indexed maker, string uri);
    event Unpacked(uint256 indexed basket, address indexed holder);
    event Price(uint256 indexed basket, address indexed seller, uint256 amount);
    event Sold(uint256 indexed basket, address indexed seller, address indexed buyer, uint256 price, uint256 royalty);

    constructor(address admin, address beneficiary, IERC20 currency)
        ERC721("DecentBaskets", "DBASK") Ownable(admin) {
        require(address(currency).code.length != 0 && beneficiary != address(this), "Invalid settlement");
        agency = beneficiary;
        usdc = currency;
        _setDefaultRoyalty(beneficiary, 1000);
    }

    function supportsInterface(bytes4 id) public view override(ERC721, ERC2981, ERC1155Holder) returns (bool) {
        return super.supportsInterface(id);
    }

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        return metadata[id];
    }

    function contents(uint256 id) external view returns (Asset[] memory) {
        _requireOwned(id);
        return packed[id];
    }

    function pack(Asset[] calldata assets, string calldata uri, uint256 price)
        external whenNotPaused nonReentrant returns (uint256 id) {
        require(assets.length != 0 && assets.length <= 32 && bytes(uri).length > 7 &&
            bytes(uri).length <= 256 && bytes7(bytes(uri)) == bytes7("ipfs://"), "Invalid basket");
        id = nextId++;
        for (uint256 i; i < assets.length; ++i) {
            Asset calldata a = assets[i];
            require(a.token.code.length != 0 && a.token != address(this) && a.amount != 0, "Invalid asset");
            for (uint256 j; j < i; ++j) {
                if (assets[j].token == a.token) {
                    require(assets[j].kind == a.kind && assets[j].id != a.id, "Duplicate or conflicting asset");
                }
            }
            if (a.kind == Kind.ERC20) {
                require(a.id == 0 && !a.token.supportsInterface(type(IERC721).interfaceId) &&
                    !a.token.supportsInterface(type(IERC1155).interfaceId), "Not fungible");
                IERC20 coin = IERC20(a.token);
                uint256 before = coin.balanceOf(address(this));
                coin.safeTransferFrom(msg.sender, address(this), a.amount);
                require(coin.balanceOf(address(this)) == before + a.amount, "Inexact deposit");
                reserved20[a.token] += a.amount;
            } else if (a.kind == Kind.ERC721) {
                require(a.amount == 1 && a.token.supportsInterface(type(IERC721).interfaceId) &&
                    !reserved721[a.token][a.id], "Invalid collectible");
                IERC721(a.token).safeTransferFrom(msg.sender, address(this), a.id);
                require(IERC721(a.token).ownerOf(a.id) == address(this), "Missing collectible");
                reserved721[a.token][a.id] = true;
            } else {
                require(a.token.supportsInterface(type(IERC1155).interfaceId), "Not ERC1155");
                IERC1155 edition = IERC1155(a.token);
                uint256 before = edition.balanceOf(address(this), a.id);
                edition.safeTransferFrom(msg.sender, address(this), a.id, a.amount, "");
                require(edition.balanceOf(address(this), a.id) == before + a.amount, "Inexact deposit");
                reserved1155[a.token][a.id] += a.amount;
            }
            packed[id].push(a);
        }
        metadata[id] = uri;
        if (price != 0) _price(id, price);
        _safeMint(msg.sender, id);
        emit Packed(id, msg.sender, uri);
    }

    function _price(uint256 id, uint256 price) private {
        offers[id] = Offer(msg.sender, price);
        emit Price(id, msg.sender, price);
    }

    function setPrice(uint256 id, uint256 price) external nonReentrant {
        require(ownerOf(id) == msg.sender, "Holder only");
        _price(id, price);
    }

    function buy(uint256 id, address seller, uint256 price) external whenNotPaused nonReentrant {
        Offer memory offer = offers[id];
        require(price > 0 && offer.price == price && offer.seller == seller && seller != msg.sender &&
            ownerOf(id) == seller, "Offer changed");
        uint256 fee = transferred[id] ? price / 10 : 0;
        _safeTransfer(seller, msg.sender, id);
        usdc.safeTransferFrom(msg.sender, seller, price - fee);
        if (fee != 0) usdc.safeTransferFrom(msg.sender, agency, fee);
        emit Sold(id, seller, msg.sender, price, fee);
    }

    function _update(address to, uint256 id, address auth) internal override returns (address from) {
        require(to != address(this), "No nested baskets");
        from = super._update(to, id, auth);
        if (from != address(0)) {
            delete offers[id];
            transferred[id] = true;
        }
    }

    function unpack(uint256 id) external nonReentrant {
        require(ownerOf(id) == msg.sender, "Holder only");
        _unpack(id, msg.sender);
    }

    function _unpack(uint256 id, address holder) private {
        _burn(id);
        delete metadata[id];
        Asset[] storage assets = packed[id];
        for (uint256 i; i < assets.length; ++i) {
            Asset memory a = assets[i];
            if (a.kind == Kind.ERC20) reserved20[a.token] -= a.amount;
            else if (a.kind == Kind.ERC721) delete reserved721[a.token][a.id];
            else reserved1155[a.token][a.id] -= a.amount;
            _send(a, holder);
        }
        delete packed[id];
        emit Unpacked(id, holder);
    }

    function _send(Asset memory a, address to) private {
        if (a.kind == Kind.ERC20) {
            IERC20 coin = IERC20(a.token);
            uint256 before = coin.balanceOf(to);
            coin.safeTransfer(to, a.amount);
            require(coin.balanceOf(to) == before + a.amount && coin.balanceOf(address(this)) >= reserved20[a.token],
                "Inexact return");
        } else if (a.kind == Kind.ERC721) {
            IERC721(a.token).safeTransferFrom(address(this), to, a.id);
        } else {
            IERC1155(a.token).safeTransferFrom(address(this), to, a.id, a.amount, "");
        }
    }

    function pause() external onlyOwner { _pause(); }
    function unpause() external onlyOwner { _unpause(); }

    function emergencyReturn(uint256 id) external onlyOwner whenPaused nonReentrant {
        _unpack(id, ownerOf(id));
    }

    function recoverStray(Asset calldata a, address to) external onlyOwner whenPaused nonReentrant {
        require(to != address(0) && to != address(this) && a.token != address(this), "Invalid recovery");
        if (a.kind == Kind.ERC20) {
            require(!a.token.supportsInterface(type(IERC721).interfaceId) &&
                IERC20(a.token).balanceOf(address(this)) >= reserved20[a.token] + a.amount, "Reserved");
        } else if (a.kind == Kind.ERC721) {
            require(a.token.supportsInterface(type(IERC721).interfaceId) && !reserved721[a.token][a.id], "Reserved");
        } else {
            require(IERC1155(a.token).balanceOf(address(this), a.id) >= reserved1155[a.token][a.id] + a.amount, "Reserved");
        }
        _send(a, to);
    }
}
