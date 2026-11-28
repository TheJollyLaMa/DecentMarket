const { expect } = require("chai");
const { ethers, network } = require("hardhat");

// Local Base fork dry run only: impersonates the live v0.3 admin inside the in-process
// hardhat fork. Nothing is signed with a real key or broadcast to Base.
(process.env.BASE_FORK_RPC ? describe : describe.skip)("BuskingCollectiveMinter Base fork rehearsal", function () {
  it("mints a collective song for a non-minter artist into the live v0.3 collection", async function () {
    expect(network.name).to.equal("hardhat");
    await network.provider.send("evm_mine");
    expect((await ethers.provider.getNetwork()).chainId).to.equal(8453n);
    const collectionAddress = "0x64D5aDc50E5513975EfF7e9ba366B7eE58586fa3";
    const adminAddress = process.env.V03_ADMIN || "0x807061DF657A7697c04045dA7d16D941861cAABc";
    const nft = await ethers.getContractAt("DecentNFT_v0_3", collectionAddress);
    const adminRole = await nft.DEFAULT_ADMIN_ROLE();
    expect(await nft.hasRole(adminRole, adminAddress)).to.equal(true);

    await network.provider.send("hardhat_impersonateAccount", [adminAddress]);
    await network.provider.send("hardhat_setBalance", [adminAddress, "0x56BC75E2D63100000"]);
    const admin = await ethers.getSigner(adminAddress);
    const [, collectiveMember, artist] = await ethers.getSigners();

    const sidecar = await (await ethers.getContractFactory("BuskingCollectiveMinter_v0_1", admin))
      .deploy(collectionAddress, adminAddress, 1000, 1000);
    await nft.connect(admin).grantRole(adminRole, await sidecar.getAddress());
    await sidecar.connect(admin).grantMinter(collectiveMember.address, 0);

    const nextId = await nft.nextTokenId();
    await sidecar.connect(collectiveMember).registerAndMintSong({
      artist: artist.address, recipient: ethers.ZeroAddress, amount: 1, maxSupply: 10,
      tokenURI: "ipfs://fork-rehearsal-song", royaltyFeeBps: 500,
    });
    expect(await nft.balanceOf(artist.address, nextId)).to.equal(1);
    expect(await nft.uri(nextId)).to.equal("ipfs://fork-rehearsal-song");
    expect(await nft.royaltyInfo(nextId, 10000)).to.deep.equal([artist.address, 500n]);
    expect(await sidecar.songArtist(nextId)).to.equal(artist.address);
    expect(await sidecar.songMintedBy(nextId)).to.equal(collectiveMember.address);
    expect(await nft.hasRole(adminRole, collectiveMember.address)).to.equal(false);

    // Removing the sidecar from v0.3 stops collective minting without touching minted songs.
    await nft.connect(admin).revokeRole(adminRole, await sidecar.getAddress());
    await expect(sidecar.connect(collectiveMember).mintEditions(nextId, ethers.ZeroAddress, 1))
      .to.be.revertedWithCustomError(nft, "AccessControlUnauthorizedAccount");
    expect(await nft.balanceOf(artist.address, nextId)).to.equal(1);
    await network.provider.send("hardhat_stopImpersonatingAccount", [adminAddress]);
  });
});
