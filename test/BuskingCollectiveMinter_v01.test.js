const { expect } = require("chai");
const { ethers, network } = require("hardhat");

describe("BuskingCollectiveMinter_v0_1", function () {
  let nft, minter, token;
  let root, alice, bob, artist, fan, pauser, outsider;

  const song = (overrides = {}) => ({
    artist: ethers.ZeroAddress,
    recipient: ethers.ZeroAddress,
    amount: 5,
    maxSupply: 100,
    tokenURI: "ipfs://song-meta",
    royaltyFeeBps: 500,
    ...overrides,
  });
  const now = async () => (await ethers.provider.getBlock("latest")).timestamp;

  beforeEach(async function () {
    [root, alice, bob, artist, fan, pauser, outsider] = await ethers.getSigners();
    nft = await (await ethers.getContractFactory("DecentNFT_v0_3")).deploy("ipfs://collection/", root.address, 500);
    minter = await (await ethers.getContractFactory("BuskingCollectiveMinter_v0_1")).deploy(
      await nft.getAddress(), root.address, 1000, 1000);
    await nft.grantRole(await nft.DEFAULT_ADMIN_ROLE(), await minter.getAddress());
    await minter.grantMinter(alice.address, 0);
  });

  it("lets a whitelisted minter self-mint into the shared v0.3 collection", async function () {
    await expect(minter.connect(alice).registerAndMintSong(song()))
      .to.emit(minter, "CollectiveSongMinted")
      .withArgs(0, alice.address, alice.address, alice.address, 5, 100, 500, "ipfs://song-meta");
    expect(await nft.balanceOf(alice.address, 0)).to.equal(5);
    expect(await minter.songArtist(0)).to.equal(alice.address);
    expect(await minter.songMintedBy(0)).to.equal(alice.address);
    expect(await nft.creatorOf(0)).to.equal(await minter.getAddress());
    expect(await nft.royaltyInfo(0, 10000)).to.deep.equal([alice.address, 500n]);
  });

  it("lets a minter mint for a non-minter artist, recording artist and mintedBy", async function () {
    expect(await minter.isActiveMinter(artist.address)).to.equal(false);
    await minter.connect(alice).registerAndMintSong(song({ artist: artist.address, royaltyFeeBps: 0 }));
    expect(await nft.balanceOf(artist.address, 0)).to.equal(5);
    expect(await nft.balanceOf(alice.address, 0)).to.equal(0);
    expect(await minter.songArtist(0)).to.equal(artist.address);
    expect(await minter.songMintedBy(0)).to.equal(alice.address);
    expect(await nft.royaltyInfo(0, 10000)).to.deep.equal([artist.address, 0n]);

    // Any other active minter may mint more of any collective song, defaulting to the artist.
    await minter.grantMinter(bob.address, 0);
    await expect(minter.connect(bob).mintEditions(0, ethers.ZeroAddress, 3))
      .to.emit(minter, "CollectiveEditionsMinted").withArgs(0, artist.address, bob.address, artist.address, 3);
    await minter.connect(bob).mintEditions(0, fan.address, 2);
    expect(await nft.balanceOf(artist.address, 0)).to.equal(8);
    expect(await nft.balanceOf(fan.address, 0)).to.equal(2);
    expect(await nft.totalMinted(0)).to.equal(10);
  });

  it("batch-mints songs for several artists and enforces caps", async function () {
    await minter.connect(alice).registerAndMintSongsBatch([
      song({ artist: artist.address }),
      song({ artist: fan.address, recipient: artist.address, tokenURI: "ipfs://second", amount: 1 }),
    ]);
    expect(await minter.songArtist(1)).to.equal(fan.address);
    expect(await nft.balanceOf(artist.address, 1)).to.equal(1);
    await expect(minter.connect(alice).registerAndMintSongsBatch([]))
      .to.be.revertedWithCustomError(minter, "InvalidBatch");
    await expect(minter.connect(alice).registerAndMintSongsBatch(Array(21).fill(song())))
      .to.be.revertedWithCustomError(minter, "InvalidBatch");
    await expect(minter.connect(alice).registerAndMintSong(song({ royaltyFeeBps: 1001 })))
      .to.be.revertedWithCustomError(minter, "RoyaltyTooHigh");
    await expect(minter.connect(alice).registerAndMintSong(song({ maxSupply: 0 })))
      .to.be.revertedWithCustomError(minter, "InvalidSupply");
    await expect(minter.connect(alice).registerAndMintSong(song({ maxSupply: 1001 })))
      .to.be.revertedWithCustomError(minter, "InvalidSupply");
    await expect(minter.connect(alice).registerAndMintSong(song({ tokenURI: "" })))
      .to.be.revertedWithCustomError(minter, "MetadataURIRequired");
    await expect(minter.connect(alice).registerAndMintSong(song({ recipient: await minter.getAddress() })))
      .to.be.revertedWithCustomError(minter, "InvalidRecipient");
    await expect(minter.connect(alice).registerAndMintSong(song({ amount: 101 })))
      .to.be.revertedWith("DecentNFT: exceeds supply cap");
    await expect(minter.connect(alice).mintEditions(99, ethers.ZeroAddress, 1))
      .to.be.revertedWithCustomError(minter, "NotCollectiveSong");
  });

  it("rejects non-minters and keeps the whitelist root-controlled", async function () {
    await expect(minter.connect(outsider).registerAndMintSong(song()))
      .to.be.revertedWithCustomError(minter, "MinterNotActive").withArgs(outsider.address);
    await expect(minter.connect(alice).grantMinter(outsider.address, 0))
      .to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await expect(minter.grantRole(await minter.MINTER_ROLE(), outsider.address))
      .to.be.revertedWithCustomError(minter, "UseGrantMinter");
    // Admin-minted v0.3 tokens are not collective songs.
    await nft.registerAndMintProductsBatch([{ recipient: root.address, amount: 1, maxSupply: 1,
      tokenURI: "ipfs://admin", royaltyReceiver: root.address, royaltyFeeBps: 0 }]);
    await expect(minter.connect(alice).mintEditions(0, alice.address, 1))
      .to.be.revertedWithCustomError(minter, "NotCollectiveSong");
  });

  it("collapses expiring grants automatically and lets anyone clean them up", async function () {
    const expiry = (await now()) + 3600;
    await expect(minter.grantMinter(bob.address, (await now()) - 1)).to.be.revertedWithCustomError(minter, "InvalidExpiry");
    await minter.grantMinter(bob.address, expiry);
    await minter.connect(bob).registerAndMintSong(song({ artist: artist.address }));
    await expect(minter.collapseExpiredMinter(bob.address)).to.be.revertedWithCustomError(minter, "MinterNotExpired");

    await network.provider.send("evm_setNextBlockTimestamp", [expiry]);
    await network.provider.send("evm_mine");
    expect(await minter.isActiveMinter(bob.address)).to.equal(false);
    await expect(minter.connect(bob).mintEditions(0, ethers.ZeroAddress, 1))
      .to.be.revertedWithCustomError(minter, "MinterNotActive");
    await expect(minter.connect(outsider).collapseExpiredMinter(bob.address))
      .to.emit(minter, "MinterExpiredCollapsed").withArgs(bob.address, expiry, outsider.address);
    expect(await minter.hasRole(await minter.MINTER_ROLE(), bob.address)).to.equal(false);
    expect(await minter.minterExpiresAt(bob.address)).to.equal(0);
    await expect(minter.collapseExpiredMinter(alice.address)).to.be.revertedWithCustomError(minter, "MinterNotExpired");
    // Songs minted under the expired grant stay with the artist.
    expect(await nft.balanceOf(artist.address, 0)).to.equal(5);
  });

  it("revokes minters explicitly and via renounce", async function () {
    await minter.grantMinter(bob.address, (await now()) + 10000);
    await expect(minter.revokeMinter(alice.address)).to.emit(minter, "MinterRevoked").withArgs(alice.address, root.address);
    await expect(minter.connect(alice).registerAndMintSong(song())).to.be.revertedWithCustomError(minter, "MinterNotActive");
    await minter.connect(bob).renounceRole(await minter.MINTER_ROLE(), bob.address);
    expect(await minter.minterExpiresAt(bob.address)).to.equal(0);
    expect(await minter.isActiveMinter(bob.address)).to.equal(false);
  });

  it("pauses via PAUSER or root and only root unpauses", async function () {
    await minter.grantRole(await minter.PAUSER_ROLE(), pauser.address);
    await expect(minter.connect(outsider).pause()).to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await minter.connect(pauser).pause();
    await expect(minter.connect(alice).registerAndMintSong(song())).to.be.revertedWithCustomError(minter, "EnforcedPause");
    await expect(minter.connect(pauser).unpause()).to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await minter.unpause();
    await minter.pause();
    await minter.unpause();
    await minter.connect(alice).registerAndMintSong(song());
  });

  it("cannot reach v0.3 admin functions and exposes no call forwarding", async function () {
    const admin = await nft.DEFAULT_ADMIN_ROLE();
    for (const signer of [alice, artist]) {
      await expect(nft.connect(signer).grantRole(admin, signer.address)).to.be.revertedWithCustomError(nft, "AccessControlUnauthorizedAccount");
      await expect(nft.connect(signer).setTokenURI(0, "ipfs://x")).to.be.revertedWithCustomError(nft, "AccessControlUnauthorizedAccount");
      await expect(nft.connect(signer).mintProduct(signer.address, 0, 1)).to.be.revertedWithCustomError(nft, "AccessControlUnauthorizedAccount");
    }
    // Sidecar roles are sidecar-local; granting one does not touch v0.3.
    await minter.grantRole(admin, outsider.address);
    expect(await nft.hasRole(admin, outsider.address)).to.equal(false);
    const names = minter.interface.fragments.filter(f => f.type === "function").map(f => f.name);
    for (const forbidden of ["multicall", "execute", "call", "setTokenURI", "setTokenRoyalty", "setBaseURI", "mintProduct", "registerToken"]) {
      expect(names).to.not.include(forbidden);
    }
  });

  it("lets only root recover stray ERC-20, ERC-1155 and ETH", async function () {
    const sidecar = await minter.getAddress();
    token = await (await ethers.getContractFactory("MockLiveToken")).deploy();
    await token.mint(sidecar, 100);
    await nft.registerAndMintProductsBatch([{ recipient: sidecar, amount: 2, maxSupply: 2,
      tokenURI: "ipfs://stray", royaltyReceiver: root.address, royaltyFeeBps: 0 }]);
    await network.provider.send("hardhat_setBalance", [sidecar, "0x64"]);

    await expect(minter.connect(alice).recoverERC20(await token.getAddress(), alice.address, 100))
      .to.be.revertedWithCustomError(minter, "AccessControlUnauthorizedAccount");
    await expect(minter.recoverERC20(await token.getAddress(), fan.address, 100))
      .to.emit(minter, "Recovered").withArgs(await token.getAddress(), fan.address, 0, 100);
    await minter.recoverERC1155(await nft.getAddress(), 0, 2, fan.address);
    const before = await ethers.provider.getBalance(fan.address);
    await minter.recoverETH(fan.address, 100);
    expect(await token.balanceOf(fan.address)).to.equal(100);
    expect(await nft.balanceOf(fan.address, 0)).to.equal(2);
    expect(await ethers.provider.getBalance(fan.address)).to.equal(before + 100n);
    await expect(minter.recoverERC20(await token.getAddress(), ethers.ZeroAddress, 1))
      .to.be.revertedWithCustomError(minter, "ZeroAddress");
  });
});
